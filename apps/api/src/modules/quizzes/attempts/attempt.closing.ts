import { randomUUID } from "node:crypto";
import {
  answerLimitStatus,
  isSameQuizAnswer,
  LEGACY_ANSWER_LIMITS,
  type QuizResponseValue,
} from "@veolms/contracts";
import type { Database, QuizGradeSource } from "@veolms/database";
import type { Kysely, Transaction } from "kysely";
import { AppError } from "../../../lib/errors.ts";
import * as repo from "../shared/quiz.repository.ts";
import { shownAnswerLimits } from "../shared/quiz.answer-limits.ts";
import { gradeQuizQuestion, hasQuizAnswer } from "../shared/quiz.grading.ts";
import type { AssignmentRow } from "../shared/quiz.presenters.ts";
import {
  finishLessonOnPass,
  publishOutcome,
  totalsFor,
} from "./attempt.finish.ts";
import { resultScope } from "./attempt.result.ts";
import { loadLastTry } from "./attempt.last-try.ts";
import {
  answerIssues,
  blankAnswersToRecord,
  classifyGradedItems,
} from "./attempt.rules.ts";
import { keptWrittenGrade } from "./attempt.try-again.ts";

type AttemptRow = NonNullable<Awaited<ReturnType<typeof repo.findAttempt>>>;

/** Enough of a course to address the result notification. */
export interface AttemptCourse {
  id: string;
  title: string;
  slug: string;
}
export type FindAttemptCourse = (
  courseId: string,
) => Promise<AttemptCourse | undefined>;

/**
 * How long after the deadline an answer save is still accepted. The page
 * saves and submits as the countdown reaches zero; without this margin that
 * last save lost a race with the clock and the answers were thrown away.
 */
export const ANSWER_SAVE_GRACE_MS = 10_000;

/**
 * When an attempt stops accepting work: its own time limit or the
 * assignment's due date, whichever comes first. The due date used to be
 * checked only when an attempt was started, so an attempt opened before it
 * could be submitted at any time afterwards.
 */
export function attemptDeadline(
  attempt: Pick<AttemptRow, "expires_at">,
  assignment: Pick<AssignmentRow, "available_until">,
): Date | null {
  const limits = [attempt.expires_at, assignment.available_until].filter(
    (value): value is Date => value instanceof Date,
  );
  if (limits.length === 0) return null;
  return new Date(Math.min(...limits.map((value) => value.getTime())));
}

/** Why a learner's own submit was refused, in the words they see. */
const REFUSAL_MESSAGES = {
  ALL_QUESTIONS_REQUIRED: "Answer every Quiz question before submitting.",
  ANSWER_TOO_LONG:
    "A written answer is longer than its question allows. Shorten it, then try again.",
  ANSWER_TOO_SHORT:
    "Some written answers are shorter than their question asks for. Add a little more, then submit.",
} as const;

export function isPastDeadline(deadline: Date | null, now: Date, graceMs = 0) {
  return deadline !== null && deadline.getTime() + graceMs <= now.getTime();
}

/**
 * Grades a locked, in-progress attempt and records the outcome.
 *
 * `requireComplete` is the normal submit: every question must be answered,
 * and every written answer must be within its question's limits.
 * `allowIncomplete` is the learner's "Submit anyway": blank and too-short
 * answers score zero instead of stopping the submit.
 * Without it the attempt is being closed because time ran out, and whatever
 * the student saved is graded — unanswered questions score zero. An attempt
 * with nothing saved at all is marked "expired" instead of a zero-score fail.
 *
 * With `aiScoring`, a written answer within its limits is left unscored
 * for the AI, and so is one under its minimum (not blank): the AI gives a
 * short answer that is right partial credit, where the minimum would have
 * scored it zero. An attempt with any such answer is closed as `submitted`
 * (being checked) with no score yet and no notice: `finishAttempt` records
 * the scores and sends the notice. Without it, written answers keep the old
 * rule (any answer within the limits earns the points).
 *
 * The caller must hold the row lock (`lockAttemptForUpdate`) and have
 * checked that the attempt is still in progress.
 */
export async function gradeLockedAttempt(
  trx: Transaction<Database>,
  input: {
    attempt: AttemptRow;
    assignment: AssignmentRow;
    /** The link was live when locked (`repo.lockAttemptForUpdate`). */
    linkLive: boolean;
    now: Date;
    submittedAt: Date;
    requireComplete: boolean;
    allowIncomplete?: boolean;
    findCourse?: FindAttemptCourse;
    /** Written answers wait for the AI (Platform → AI is set up). */
    aiScoring?: boolean;
  },
) {
  const { attempt, assignment, now, requireComplete } = input;
  // What the learner will be shown once this attempt is closed. Prompts and
  // explanations are read only if that result will carry them.
  const scope = resultScope(
    { status: "graded", attempt_number: attempt.attempt_number },
    assignment,
    now,
  );
  const questions = await repo.listGradingQuestions(
    trx,
    attempt.quiz_version_id,
    {
      prompt: scope.includeFeedback,
      explanation: scope.includeFeedback && scope.revealAnswers,
    },
  );
  const options = await repo.listKeyOptions(
    trx,
    questions.map((question) => question.id),
    { feedback: scope.includeFeedback && scope.revealAnswers },
  );
  const answers = await repo.listAnswers(trx, attempt.id);
  // A try filled in from the last one: what it was filled with, so an
  // unchanged written answer keeps its score and an untouched try can expire.
  const filledFrom = attempt.prefilled_from_attempt_id
    ? await repo.findAttempt(trx, attempt.prefilled_from_attempt_id)
    : undefined;
  const lastTry =
    filledFrom && (input.aiScoring === true || !requireComplete)
      ? await loadLastTry(trx, {
          versionId: attempt.quiz_version_id,
          source: filledFrom,
        })
      : null;
  const graded = questions.map((question) => {
    const answer = answers.find((item) => item.question_id === question.id);
    const response = answer
      ? (answer.response_value as QuizResponseValue)
      : null;
    const correctOptions = options.filter(
      (option) => option.question_id === question.id && option.is_correct,
    );
    const answerLimits = shownAnswerLimits(
      question.question_type,
      question.answer_limits,
    );
    const textResponse = response?.textResponse ?? null;
    const score = gradeQuizQuestion({
      questionType: question.question_type,
      points: Number(question.points),
      selectedOptionIds: response?.selectedOptionIds ?? [],
      correctOptionIds: correctOptions.map((option) => option.id),
      textResponse,
      answerLimits,
    });
    const written = question.question_type === "short_answer";
    const measured = written
      ? answerLimitStatus(
          textResponse ?? "",
          answerLimits ?? LEGACY_ANSWER_LIMITS,
        )
      : null;
    // The AI judges a short answer itself: the minimum is not applied.
    const limitStatus =
      input.aiScoring === true && measured === "too_short" ? "ok" : measured;
    // Left for the AI: a written answer within its limits.
    const waitsForAi =
      written && input.aiScoring === true && limitStatus === "ok";
    // The same text as the try it was filled from, for a question that still
    // reads the same: its AI score stands.
    const earlier = lastTry?.earlier.get(question.id);
    const kept =
      waitsForAi && earlier
        ? keptWrittenGrade({
            currentText: textResponse ?? "",
            earlier: earlier.answer,
            earlierPoints: earlier.points,
            points: Number(question.points),
            questionUnchanged: earlier.questionUnchanged,
          })
        : null;
    return {
      question,
      answer,
      answered: hasQuizAnswer(response),
      limitStatus,
      pending: waitsForAi && !kept,
      source: (written && limitStatus === "ok"
        ? "rule"
        : "key") as QuizGradeSource,
      ...score,
      ...(kept && {
        pointsAwarded: kept.pointsAwarded,
        isCorrect: kept.isCorrect,
        source: kept.gradeSource,
      }),
      kept: kept?.ai ?? null,
    };
  });

  // Time ran out on a try nobody changed since it was filled in: it is not
  // graded as a copy of the last try, it expires like a blank one.
  const untouched =
    !requireComplete &&
    lastTry !== null &&
    answers.every((saved) =>
      isSameQuizAnswer(
        saved.response_value as QuizResponseValue,
        lastTry.answers[saved.question_id],
      ),
    );
  const decision = untouched
    ? ({ kind: "expire" } as const)
    : classifyGradedItems(
        graded.map((item) => ({
          questionId: item.question.id,
          answered: item.answered,
          limitStatus: item.limitStatus,
        })),
        requireComplete,
        { allowIncomplete: input.allowIncomplete },
      );
  if (decision.kind === "refuse") {
    const { code, questionIds } = decision;
    // A blank question names no ids, as before; a written answer outside
    // its limits names each question it is about, for the page to jump to.
    throw new AppError(
      400,
      code,
      REFUSAL_MESSAGES[code],
      code === "ALL_QUESTIONS_REQUIRED"
        ? undefined
        : answerIssues(
            questionIds,
            code === "ANSWER_TOO_LONG" ? "Too long" : "Too short",
          ),
    );
  }
  if (decision.kind === "expire") {
    // Rows copied from the last try are not this learner's work: an expired
    // try shows no review and no marks, like a blank one.
    await repo.deleteAnswersForAttempt(trx, attempt.id);
    const closed = await repo.updateAttempt(trx, attempt.id, {
      status: "expired",
    });
    return {
      outcome: "expired" as const,
      attempt: closed,
      scope,
      questions,
      options,
      answers: [],
    };
  }

  // "Submit anyway": a question with nothing saved gets a blank answer, so
  // the result can say it was not answered.
  const blankIds = new Set(
    blankAnswersToRecord(
      graded.map((item) => ({
        questionId: item.question.id,
        saved: Boolean(item.answer),
      })),
      {
        requireComplete,
        allowIncomplete: input.allowIncomplete === true,
      },
    ),
  );
  for (const item of graded) {
    if (!blankIds.has(item.question.id)) continue;
    item.answer = {
      id: randomUUID(),
      question_id: item.question.id,
      response_value: { selectedOptionIds: [] },
      is_correct: false,
      points_awarded: 0,
      grade_source: "key",
      ai_score: null,
      ai_confidence: null,
      ai_feedback: null,
      ai_unsure: false,
      time_spent_seconds: null,
      created_at: now,
    };
    item.isCorrect = false;
    item.pointsAwarded = 0;
    item.pending = false;
    item.source = "key";
    item.kept = null;
  }

  /** The earlier AI verdicts of unchanged written answers, to write back. */
  const keptRows = graded.flatMap((item) =>
    item.kept ? [{ questionId: item.question.id, ...item.kept }] : [],
  );

  // Written answers the AI will score: the attempt is being checked.
  if (graded.some((item) => item.pending)) {
    await repo.upsertAnswers(
      trx,
      graded
        .filter((item) => item.answer)
        .map((item) => ({
          id: item.answer!.id,
          attempt_id: attempt.id,
          question_id: item.question.id,
          response_value: item.answer!.response_value,
          is_correct: item.pending ? null : item.isCorrect,
          points_awarded: item.pending ? null : item.pointsAwarded,
          grade_source: item.pending ? null : item.source,
          graded_at: item.pending ? null : now,
          time_spent_seconds: item.answer!.time_spent_seconds,
          created_at: item.answer!.created_at,
          updated_at: now,
        })),
    );
    await repo.keepEarlierGrades(trx, attempt.id, keptRows);
    const closed = await repo.updateAttempt(trx, attempt.id, {
      status: "submitted",
      submitted_at: input.submittedAt,
      score_obtained: null,
      max_score: null,
      score_percentage: null,
      is_passed: null,
      grading_tries: 0,
      // Marks the attempt as waiting for the AI; finishing clears it.
      grading_next_at: now,
      grading_lease_until: null,
      // Not `submittedAt`: that is the deadline when it closed late.
      grading_since: now,
    });
    return {
      outcome: "submitted" as const,
      attempt: closed,
      scope,
      questions,
      options,
      answers: await repo.listAnswers(trx, attempt.id),
    };
  }

  const { score, maxScore, percentage, passed } = totalsFor(
    graded.map((item) => Number(item.question.points)),
    graded.map((item) => item.pointsAwarded),
    Number(assignment.pass_percentage),
  );
  await repo.upsertAnswers(
    trx,
    graded
      .filter((item) => item.answer)
      .map((item) => ({
        id: item.answer!.id,
        attempt_id: attempt.id,
        question_id: item.question.id,
        response_value: item.answer!.response_value,
        is_correct: item.isCorrect,
        points_awarded: item.pointsAwarded,
        grade_source: item.source,
        graded_at: now,
        time_spent_seconds: item.answer!.time_spent_seconds,
        created_at: item.answer!.created_at,
        updated_at: now,
      })),
  );
  await repo.keepEarlierGrades(trx, attempt.id, keptRows);
  const closed = await repo.updateAttempt(trx, attempt.id, {
    status: "graded",
    submitted_at: input.submittedAt,
    score_obtained: score,
    max_score: maxScore,
    score_percentage: percentage,
    is_passed: passed,
    pass_percentage: Number(assignment.pass_percentage),
  });

  await publishOutcome(trx, {
    attempt,
    assignment,
    linkLive: input.linkLive,
    findCourse: input.findCourse,
    now,
    score,
    maxScore,
    percentage,
    passed,
  });
  await finishLessonOnPass(trx, {
    userId: attempt.user_id,
    assignment,
    linkLive: input.linkLive,
    passed,
    now,
  });
  return {
    outcome: "graded" as const,
    attempt: closed,
    scope,
    questions,
    options,
    // The answers as just graded, so the result needs no second read.
    answers: graded.flatMap((item) =>
      item.answer
        ? [
            {
              ...item.answer,
              is_correct: item.isCorrect,
              points_awarded: item.pointsAwarded,
              grade_source: item.source,
              ...item.kept,
            },
          ]
        : [],
    ),
  };
}
/** A closed attempt and everything its result is built from. */
export type GradedAttempt = Awaited<ReturnType<typeof gradeLockedAttempt>>;

/**
 * Closes attempts whose time is up. Every place that used to stamp an
 * overdue attempt "expired" — discarding the answers the student had saved
 * and consuming the attempt with no score — goes through here instead.
 */
export function createAttemptCloser(options: {
  database: Kysely<Database>;
  /** Omitted by the offline reaper, which then sends no result notice. */
  findCourse?: FindAttemptCourse;
  /** True when written answers should wait for the AI's score. */
  aiScoring?: () => Promise<boolean>;
}) {
  const { database, findCourse } = options;

  /**
   * Closes the attempt if it is in progress and past its deadline (plus
   * `graceMs`). Takes the row lock, so it cannot overwrite an attempt that
   * a concurrent submit has just graded. Returns the attempt as it now is.
   */
  async function closeIfOverdue(attemptId: string, now: Date, graceMs = 0) {
    // Read before the transaction: it may look up settings.
    const aiScoring = (await options.aiScoring?.()) ?? false;
    return await database.transaction().execute(async (trx) => {
      const lockedRow = await repo.lockAttemptForUpdate(trx, attemptId);
      const locked = lockedRow?.attempt;
      if (!locked || locked.status !== "in_progress") return locked;
      const assignment = await repo.findAssignment(trx, locked.assignment_id);
      if (!assignment) return locked;
      const deadline = attemptDeadline(locked, assignment);
      if (!deadline || !isPastDeadline(deadline, now, graceMs)) return locked;
      await gradeLockedAttempt(trx, {
        attempt: locked,
        assignment,
        linkLive: lockedRow.linkLive,
        now,
        submittedAt: deadline,
        requireComplete: false,
        findCourse,
        aiScoring,
      });
      return await repo.findAttempt(trx, attemptId);
    });
  }

  /** Closes abandoned attempts nobody came back to. */
  async function closeOverdueAttempts(now: Date = new Date(), limit = 500) {
    const overdue = await repo.listOverdueAttempts(
      database,
      new Date(now.getTime() - ANSWER_SAVE_GRACE_MS),
      limit,
    );
    const closed: typeof overdue = [];
    let failed = 0;
    for (const attempt of overdue) {
      try {
        const result = await closeIfOverdue(
          attempt.id,
          now,
          ANSWER_SAVE_GRACE_MS,
        );
        if (result && result.status !== "in_progress") closed.push(attempt);
      } catch {
        // One unreadable attempt must not stop the rest being closed.
        failed += 1;
      }
    }
    return { closed, failed };
  }

  return { closeIfOverdue, closeOverdueAttempts };
}
