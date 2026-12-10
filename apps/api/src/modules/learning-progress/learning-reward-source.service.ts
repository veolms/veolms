import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";

import * as repository from "./learning-reward-source.repository.ts";

/**
 * Public read surface of the learning ledger for the gamification module.
 *
 * The gamification engine awards points from what the server already
 * persisted; it never sees a progress request, a reported watch time or a
 * client-computed streak.
 */
export function createLearningRewardSource({
  database,
}: {
  database: Kysely<Database>;
}) {
  return {
    listActivityDays: (
      options: Parameters<typeof repository.listActivityDays>[1],
      executor: DatabaseExecutor = database,
    ) => repository.listActivityDays(executor, options),

    listStreaksUpdatedSince: (
      options: Parameters<typeof repository.listStreaksUpdatedSince>[1],
      executor: DatabaseExecutor = database,
    ) => repository.listStreaksUpdatedSince(executor, options),

    countQualifiedDays: (
      userId: string,
      sinceDate?: string,
      executor: DatabaseExecutor = database,
    ) => repository.countQualifiedDays(executor, userId, sinceDate),

    getBestStreak: (userId: string, executor: DatabaseExecutor = database) =>
      repository.getBestStreak(executor, userId),

    findTimeZone: (userId: string, executor: DatabaseExecutor = database) =>
      repository.findTimeZone(executor, userId),
  };
}

export type LearningRewardSource = ReturnType<
  typeof createLearningRewardSource
>;
export type {
  ActivityDayCursor,
  LearningRewardActivityDay,
  LearningStreakRewardRow,
  StreakCursor,
} from "./learning-reward-source.repository.ts";
