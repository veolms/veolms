import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";

import * as repository from "./quiz-reward-source.repository.ts";

/**
 * Public quiz-outcome read surface for the gamification module.
 *
 * Participation is a finalized attempt. Accuracy is a correct answer on the
 * first attempt, graded by the server. Both are read from committed rows so
 * an award can never happen before the quiz transaction commits.
 */
export function createQuizRewardSource({
  database,
}: {
  database: Kysely<Database>;
}) {
  return {
    listSubmittedAttempts: (
      options: Parameters<typeof repository.listSubmittedAttempts>[1],
      executor: DatabaseExecutor = database,
    ) => repository.listSubmittedAttempts(executor, options),

    listFirstAttemptCorrectAnswers: (
      options: Parameters<typeof repository.listFirstAttemptCorrectAnswers>[1],
      executor: DatabaseExecutor = database,
    ) => repository.listFirstAttemptCorrectAnswers(executor, options),
  };
}

export type QuizRewardSource = ReturnType<typeof createQuizRewardSource>;
export type {
  QuizAnswerCursor,
  QuizAttemptCursor,
  QuizFirstAttemptAnswerRow,
  QuizParticipationRow,
} from "./quiz-reward-source.repository.ts";
