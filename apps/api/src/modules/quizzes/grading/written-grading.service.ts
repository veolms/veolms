import {
  answerLimitStatus,
  LEGACY_ANSWER_LIMITS,
  type QuizResponseValue,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import { AppError } from "../../../lib/errors.ts";
import type { AiService } from "../../ai/index.ts";
import * as repo from "../shared/quiz.repository.ts";
import { shownAnswerLimits } from "../shared/quiz.answer-limits.ts";
import type { FindAttemptCourse } from "../attempts/attempt.closing.ts";
import { finishAttempt, type AfterClose } from "../attempts/attempt.finish.ts";
import {
  CHAT_SCHEMA,
  CHAT_SYSTEM,
  JEV_CRITERIA,
  JEV_GAP_INSTRUCTIONS,
  JEV_GAPS,
  JEV_INSTRUCTIONS,
  LOW_CONFIDENCE,
  chatUser,
  convertChatGrades,
  jevFeedback,
  jevScoreToLevel,
  jevState,
  writtenIsCorrect,
  writtenPoints,
  type WrittenGrade,
  type WrittenItem,
} from "./written-scoring.ts";

/** What the grading needs of the AI layer (the one pipeline every AI call uses). */
export type GradingAi = Pick<AiService, "gradingPlan" | "runScore" | "runJson">;

/** Room for a short verdict per answer. */
const TOKENS_PER_ANSWER = 250;
const TOKENS_BASE = 400;

/**
 * Like `Promise.all`, but a failure is thrown only once every call has
 * ended: a call still running could otherwise write to the AI ledger after
 * the worker has stopped and the database is closed.
 */
export async function settleAll<T>(calls: readonly Promise<T>[]): Promise<T[]> {
  const settled = await Promise.allSettled(calls);
  const failed = settled.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
  return settled.map((result) => (result as PromiseFulfilledResult<T>).value);
}

function textOf(responseValue: unknown): string {
  const text = (responseValue as { textResponse?: unknown } | null)
    ?.textResponse;
  return typeof text === "string" ? text : "";
}

/**
 * Scores written quiz answers with AI and closes the attempt. Jev scores
 * each answer against five levels; a chat model (the fallback when Jev has
 * no key) scores them all in one JSON call. A verdict the AI is unsure of
 * is checked once more by the Balanced tier, and stays marked "unsure" if
 * that is unsure too, for staff to look at.
 *
 * The AI reads only the question, the author's explanation and the answer:
 * never the learner's name, email or id.
 */
export function createWrittenGradingService(options: {
  database: Kysely<Database>;
  ai: GradingAi;
  findCourse?: FindAttemptCourse;
  now?: () => Date;
}) {
  const { database, ai } = options;
  const now = options.now ?? (() => new Date());

  /** True when written answers can be scored by AI now. */
  async function available() {
    return (await ai.gradingPlan()) !== null;
  }

  async function chatGrades(
    items: readonly WrittenItem[],
    call: { userId: string; attemptId: string; signal?: AbortSignal },
    pick: { model: string } | { tier: "balanced" },
  ): Promise<WrittenGrade[]> {
    const ids = items.map((item) => item.questionId);
    // A reply that misses or invents an answer is asked for once more.
    for (let tries = 0; ; tries += 1) {
      const { text } = await ai.runJson({
        feature: "quiz.grade",
        userId: call.userId,
        subjectId: call.attemptId,
        background: true,
        system: CHAT_SYSTEM,
        user: chatUser(items),
        schema: CHAT_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: TOKENS_BASE + TOKENS_PER_ANSWER * items.length,
        effort: "low",
        signal: call.signal,
        ...pick,
      });
      try {
        return convertChatGrades(text, ids);
      } catch (error) {
        if (tries >= 1) throw error;
      }
    }
  }

  async function jevGrades(
    items: readonly WrittenItem[],
    model: string,
    call: { userId: string; attemptId: string; signal?: AbortSignal },
  ): Promise<WrittenGrade[]> {
    return await settleAll(
      items.map(async (item) => {
        const result = await ai.runScore({
          feature: "quiz.grade",
          userId: call.userId,
          subjectId: call.attemptId,
          background: true,
          model,
          state: jevState(item),
          instructions: JEV_INSTRUCTIONS,
          criteria: [...JEV_CRITERIA],
          choice: { instructions: JEV_GAP_INSTRUCTIONS, options: JEV_GAPS },
          signal: call.signal,
        });
        const level = jevScoreToLevel(result.score);
        return {
          questionId: item.questionId,
          level,
          confidence: result.confidence,
          feedback: jevFeedback(level, result.choice),
        };
      }),
    );
  }

  /** Low-confidence verdicts, checked once more by the Balanced tier. */
  async function recheck(
    items: readonly WrittenItem[],
    grades: WrittenGrade[],
    call: { userId: string; attemptId: string; signal?: AbortSignal },
  ) {
    const doubtful = items.filter(
      (item) =>
        grades.find((grade) => grade.questionId === item.questionId)!
          .confidence < LOW_CONFIDENCE,
    );
    const unsure = new Set(doubtful.map((item) => item.questionId));
    if (doubtful.length === 0) return { grades, unsure };
    let second: WrittenGrade[];
    try {
      second = await chatGrades(doubtful, call, { tier: "balanced" });
    } catch (error) {
      // Stopped (the request ran out of time): the whole scoring stops.
      if (call.signal?.aborted) throw error;
      // No Balanced model, or it failed: the first verdict stands, unsure.
      return { grades, unsure };
    }
    const merged = grades.map((grade) => {
      const again = second.find((s) => s.questionId === grade.questionId);
      if (!again) return grade;
      if (again.confidence >= LOW_CONFIDENCE) unsure.delete(grade.questionId);
      return again;
    });
    return { grades: merged, unsure };
  }

  /**
   * Scores the attempt's written answers that wait for the AI (or, with
   * `rescore`, those once scored by the old rule) and closes it. Throws
   * the AI layer's AppError when the AI can't score now; the caller
   * decides to wait, retry later, or fall back to the rule. Returns the
   * attempt as closed, or null when there was nothing to do.
   */
  async function scoreAttempt(
    attemptId: string,
    input: {
      signal?: AbortSignal;
      notify: boolean;
      rescore?: boolean;
      /** Saved in the same transaction as the new scores. */
      afterClose?: AfterClose;
    },
  ) {
    const attempt = await repo.findAttempt(database, attemptId);
    if (!attempt) return null;
    if (attempt.status !== (input.rescore ? "graded" : "submitted"))
      return null;
    const rows = await repo.listWrittenAnswersToScore(
      database,
      attemptId,
      input.rescore ? "rule" : "pending",
    );
    const items: WrittenItem[] = rows.map((row) => ({
      questionId: row.question_id,
      prompt: row.prompt,
      points: Number(row.points),
      reference: row.explanation?.trim() ? row.explanation : null,
      answer: textOf(row.response_value),
      quizTitle: row.quiz_title,
      lessonTitle: row.lesson_title ?? null,
    }));
    let grades: WrittenGrade[] = [];
    let unsure = new Set<string>();
    if (items.length > 0) {
      const plan = await ai.gradingPlan();
      if (!plan)
        throw new AppError(
          503,
          "AI_NOT_CONFIGURED",
          "AI is off or has no key, so written answers can't be scored by AI.",
        );
      const call = {
        userId: attempt.user_id,
        attemptId,
        signal: input.signal,
      };
      const first =
        plan.kind === "score"
          ? await jevGrades(items, plan.model, call)
          : await chatGrades(items, call, { model: plan.model });
      ({ grades, unsure } = await recheck(items, first, call));
    }
    const rowsToWrite: repo.AnswerGradeRow[] = items.map((item) => {
      const grade = grades.find((g) => g.questionId === item.questionId)!;
      return {
        questionId: item.questionId,
        is_correct: writtenIsCorrect(grade.level),
        points_awarded: writtenPoints(item.points, grade.level),
        grade_source: "ai",
        ai_score: grade.level,
        ai_confidence: grade.confidence,
        ai_feedback: grade.feedback,
        ai_unsure: unsure.has(item.questionId),
      };
    });
    return await database.transaction().execute(
      async (trx) =>
        await finishAttempt(trx, {
          attemptId,
          grades: rowsToWrite,
          now: now(),
          notify: input.notify,
          rescore: input.rescore,
          findCourse: options.findCourse,
          afterClose: input.afterClose,
        }),
    );
  }

  /**
   * AI could not score the attempt (off, no key, or a day of failures):
   * its waiting written answers get the old rule (full points within the
   * limits), marked `rule`, so the learner is not left waiting. One under
   * its minimum, sent to the AI only because AI was on, scores zero as it
   * did before.
   */
  async function fallbackToRule(attemptId: string) {
    const rows = await repo.listWrittenAnswersToScore(
      database,
      attemptId,
      "pending",
    );
    return await database.transaction().execute(
      async (trx) =>
        await finishAttempt(trx, {
          attemptId,
          grades: rows.map((row) => {
            const within = withinLimits(row);
            return {
              questionId: row.question_id,
              is_correct: within,
              points_awarded: within ? Number(row.points) : 0,
              grade_source: within ? ("rule" as const) : ("key" as const),
              ai_score: null,
              ai_confidence: null,
              ai_feedback: null,
              ai_unsure: false,
            };
          }),
          now: now(),
          notify: true,
          findCourse: options.findCourse,
        }),
    );
  }

  return { available, scoreAttempt, fallbackToRule };
}

/** The old rule's test: a written answer that is not under its minimum. */
function withinLimits(row: {
  response_value: unknown;
  answer_limits: unknown;
}): boolean {
  const text = (row.response_value as QuizResponseValue).textResponse ?? "";
  const limits =
    shownAnswerLimits("short_answer", row.answer_limits) ??
    LEGACY_ANSWER_LIMITS;
  return answerLimitStatus(text, limits) === "ok";
}

export type WrittenGradingService = ReturnType<
  typeof createWrittenGradingService
>;
