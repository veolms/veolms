import { DEFAULT_DAILY_GOAL_MINUTES } from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import type { FastifyRequest } from "fastify";
import { sql, type Kysely } from "kysely";

import { systemClock, type Clock } from "../../lib/clock.ts";
import {
  createPlatformSettingsService,
  type PlatformSettingsService,
  type StreakThresholdPolicy,
} from "../platform/index.ts";
import { createDeviceTimeZone } from "./device-time-zone.ts";
import * as learningProgressRepository from "./learning-progress.repository.ts";
import {
  createLearningStreakService,
  type LearningStreakService,
} from "./learning-streak.service.ts";

/**
 * What other modules (coding practice) use to count learning that is not a
 * watched video into the learner's day: streak, today's goal, the calendar
 * and the course split. The caller passes its own executor so the credit
 * goes in the same transaction as the work that earned it, and caps the
 * seconds by the time that really passed.
 */
export function createLearningActivityCredit({
  database,
  clock = systemClock,
  platformSettings = createPlatformSettingsService({ database, clock }),
  streakService = createLearningStreakService({ database, clock }),
}: {
  database: Kysely<Database>;
  clock?: Clock;
  platformSettings?: Pick<PlatformSettingsService, "getStreakThresholdPolicy">;
  streakService?: Pick<LearningStreakService, "rebuild">;
}) {
  const deviceTimeZone = createDeviceTimeZone(database);

  /**
   * Rebuilds the streak row from the ledger through the caller's executor.
   * Inside a transaction the rebuild runs under a savepoint: a failed rebuild
   * must not abort the draft or accrual the transaction is saving. The read
   * model is self-healing, so the next read rebuilds it from the ledger
   * anyway.
   */
  async function rebuildSafely(userId: string, executor: DatabaseExecutor) {
    if (!executor.isTransaction) {
      try {
        await streakService.rebuild(userId, executor);
      } catch {
        // A later read rebuilds the durable row from the ledger.
      }
      return;
    }
    await sql`savepoint rebuild_learning_streak`.execute(executor);
    try {
      await streakService.rebuild(userId, executor);
      await sql`release savepoint rebuild_learning_streak`.execute(executor);
    } catch {
      // Undo only the failed rebuild; the caller's work stays committable.
      await sql`rollback to savepoint rebuild_learning_streak`.execute(
        executor,
      );
    }
  }

  return {
    async credit(
      executor: DatabaseExecutor,
      input: {
        userId: string;
        courseId: string;
        seconds: number;
        completions: number;
        /**
         * Read by {@link loadThresholdPolicy} before the caller opens its
         * transaction, so this write needs no second connection.
         */
        thresholdPolicy: StreakThresholdPolicy;
      },
    ) {
      // Judge and accrue against one instant, so a save that lands between
      // them cannot be judged by a different day boundary.
      const now = clock.now();
      const accrual = await learningProgressRepository.accrueDailyActivity(
        executor,
        {
          ...input,
          defaultGoalMinutes: DEFAULT_DAILY_GOAL_MINUTES,
          thresholdPolicy: input.thresholdPolicy,
          now,
        },
      );
      if (accrual && !accrual.previous_qualified && accrual.qualified) {
        await rebuildSafely(input.userId, executor);
      }
      return accrual;
    },
    /**
     * The threshold in force now. Read it before opening a transaction and
     * pass it to {@link credit}, so the transaction never reaches for a
     * second connection while it holds one.
     */
    async loadThresholdPolicy() {
      return await platformSettings.getStreakThresholdPolicy();
    },
    /**
     * A preHandler for the reads a learner who only codes starts from: their
     * device's zone (`?timeZone=`) becomes theirs if they have none yet, as a
     * played video's report does it.
     */
    async rememberTimeZone(request: FastifyRequest) {
      const { timeZone } = request.query as { timeZone?: string };
      if (request.user) await deviceTimeZone.seed(request.user.id, timeZone);
    },
    /** The zone the learner's days are counted in (UTC until one is known). */
    async timeZone(executor: DatabaseExecutor, userId: string) {
      const settings =
        await learningProgressRepository.findUserLearningSettings(
          executor,
          userId,
        );
      return settings?.time_zone ?? "UTC";
    },
  };
}

export type LearningActivityCredit = ReturnType<
  typeof createLearningActivityCredit
>;
