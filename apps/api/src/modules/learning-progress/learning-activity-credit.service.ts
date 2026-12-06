import { DEFAULT_DAILY_GOAL_MINUTES } from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";

import { systemClock, type Clock } from "../../lib/clock.ts";
import {
  createPlatformSettingsService,
  type PlatformSettingsService,
} from "../platform/index.ts";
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
  return {
    async credit(
      executor: DatabaseExecutor,
      input: {
        userId: string;
        courseId: string;
        seconds: number;
        completions: number;
      },
    ) {
      const thresholdPolicy = await platformSettings.getStreakThresholdPolicy();
      const accrual = await learningProgressRepository.accrueDailyActivity(
        executor,
        {
          ...input,
          defaultGoalMinutes: DEFAULT_DAILY_GOAL_MINUTES,
          thresholdPolicy,
          now: clock.now(),
        },
      );
      if (accrual && !accrual.previous_qualified && accrual.qualified) {
        try {
          // Same transaction: the day's qualifying row is uncommitted.
          await streakService.rebuild(input.userId, executor);
        } catch {
          // A later read rebuilds the durable row from the ledger.
        }
      }
      return accrual;
    },
    /** The zone the learner's days are counted in (UTC until they set one). */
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
