import type { QuizPreviousAttempt, QuizResponseValue } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import * as repo from "../shared/quiz.repository.ts";
import {
  carryAnswer,
  matchAcrossVersions,
  wrongLastTime,
} from "./attempt.try-again.ts";

type AttemptRow = NonNullable<Awaited<ReturnType<typeof repo.findAttempt>>>;
type AnswerRow = Awaited<ReturnType<typeof repo.listAnswers>>[number];

/**
 * What a try on `versionId` can take from an earlier closed try `source`.
 * Every key is a question id of `versionId`.
 */
export async function loadLastTry(
  database: DatabaseExecutor,
  input: { versionId: string; source: AttemptRow },
): Promise<{
  /** The earlier answers that still fit a question here. */
  answers: Record<string, QuizResponseValue>;
  /** Questions that did not earn full marks last time. */
  wrongQuestionIds: string[];
  /** The matched earlier answer and its question's points, for regrading. */
  earlier: Map<string, { answer: AnswerRow; points: number }>;
}> {
  const { versionId, source } = input;
  const include = { prompt: false, explanation: false };
  const [newQuestions, oldQuestions, oldAnswers] = await Promise.all([
    repo.listGradingQuestions(database, versionId, include),
    repo.listGradingQuestions(database, source.quiz_version_id, include),
    repo.listAnswers(database, source.id),
  ]);
  const lineage = await repo.listQuestionLineage(
    database,
    newQuestions.map((question) => question.id),
  );
  const matched = matchAcrossVersions(
    newQuestions.map((question) => question.id),
    lineage,
    new Set(oldQuestions.map((question) => question.id)),
  );
  const choiceIds = (questions: { id: string; question_type: string }[]) =>
    questions
      .filter((question) => question.question_type !== "short_answer")
      .map((question) => question.id);
  const [newOptions, oldOptions] = await Promise.all([
    repo.listAttemptOptions(database, choiceIds(newQuestions)),
    repo.listAttemptOptions(database, choiceIds(oldQuestions)),
  ]);

  const oldPoints = new Map(
    oldQuestions.map((question) => [question.id, Number(question.points)]),
  );
  const answers: Record<string, QuizResponseValue> = {};
  const earlier = new Map<string, { answer: AnswerRow; points: number }>();
  for (const question of newQuestions) {
    const oldId = matched.get(question.id);
    const answer = oldAnswers.find((row) => row.question_id === oldId);
    if (!oldId || !answer) continue;
    earlier.set(question.id, { answer, points: oldPoints.get(oldId) ?? 0 });
    const carried = carryAnswer({
      questionType: question.question_type,
      sameVersion: source.quiz_version_id === versionId,
      old: answer.response_value as QuizResponseValue,
      oldOptions: oldOptions
        .filter((option) => option.question_id === oldId)
        .map((option) => ({ id: option.id, text: option.option_text })),
      newOptions: newOptions
        .filter((option) => option.question_id === question.id)
        .map((option) => ({ id: option.id, text: option.option_text })),
    });
    if (carried) answers[question.id] = carried;
  }
  return {
    answers,
    wrongQuestionIds: wrongLastTime({ matched, oldPoints, oldAnswers }),
    earlier,
  };
}

/**
 * The try this one was filled in from, as the result compares against it.
 * Null for a try that was not filled in (or whose source has no score).
 */
export async function previousAttemptOf(
  database: DatabaseExecutor,
  attempt: AttemptRow,
): Promise<QuizPreviousAttempt | null> {
  if (!attempt.prefilled_from_attempt_id) return null;
  const source = await repo.findAttempt(
    database,
    attempt.prefilled_from_attempt_id,
  );
  if (!source || source.score_obtained === null) return null;
  return {
    attemptNumber: source.attempt_number,
    scoreObtained: Number(source.score_obtained),
    maxScore: Number(source.max_score),
    scorePercentage: Number(source.score_percentage),
    sameQuizVersion: source.quiz_version_id === attempt.quiz_version_id,
  };
}
