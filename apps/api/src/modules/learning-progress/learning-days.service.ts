import { DEFAULT_DAILY_GOAL_MINUTES } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { systemClock, type Clock } from "../../lib/clock.ts";
import * as historyRepository from "./learning-history.repository.ts";
import * as progressRepository from "./learning-progress.repository.ts";
import { createLearningStreakService } from "./learning-streak.service.ts";

export interface LearningDay {
  seconds: number;
  goalMet: boolean;
}

export interface LearningDaysView {
  /** Today in the learner's zone, `YYYY-MM-DD`. */
  today: string;
  timeZone: string;
  /** Today's goal: the one the day began with, else the learner's own. */
  goalSeconds: number;
  streak: number;
  /** Only dates with something recorded. */
  days: Map<string, LearningDay>;
}

/**
 * A learner's days as the Progress page shows them: the same today, the same
 * goal kept per day and the same streak, for features that draw their own
 * calendar. Left out, the range is today alone.
 */
export function createLearningDays({
  database,
  clock = systemClock,
}: {
  database: Kysely<Database>;
  clock?: Clock;
}) {
  const streaks = createLearningStreakService({ database, clock });

  return {
    async read(
      userId: string,
      { from, to }: { from?: string; to?: string } = {},
    ): Promise<LearningDaysView> {
      const [calendar, settings] = await Promise.all([
        historyRepository.findLearnerCalendar(database, userId, clock.now()),
        progressRepository.findUserLearningSettings(database, userId),
      ]);
      const goalMinutes =
        calendar.dailyGoalMinutes ?? DEFAULT_DAILY_GOAL_MINUTES;
      const [rows, streak] = await Promise.all([
        historyRepository.listDailyActivity(database, {
          userId,
          from: from ?? calendar.today,
          to: to ?? calendar.today,
          defaultGoalMinutes: goalMinutes,
        }),
        streaks.getSnapshot(userId, { localToday: calendar.today }),
      ]);
      const todayRow = rows.find((row) => row.activity_date === calendar.today);
      return {
        today: calendar.today,
        timeZone: settings?.time_zone ?? "UTC",
        goalSeconds: (todayRow?.goal_minutes ?? goalMinutes) * 60,
        streak: streak.currentStreakDays,
        days: new Map(
          rows.map((row) => [
            row.activity_date,
            {
              seconds: row.seconds,
              goalMet: row.seconds >= (row.goal_minutes ?? goalMinutes) * 60,
            },
          ]),
        ),
      };
    },
  };
}

export type LearningDays = ReturnType<typeof createLearningDays>;
