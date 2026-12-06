import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";

import { localDateInZone, systemClock, type Clock } from "../../lib/clock.ts";
import * as progressRepository from "./learning-progress.repository.ts";
import * as repository from "./learning-streak.repository.ts";

export type LearningStreakSnapshot = repository.UserLearningStreak;

function previousDay(date: string): string {
  const time = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(time)) return date;
  return new Date(time - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function dateString(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString().slice(0, 10)
    : value.slice(0, 10);
}

/**
 * Reads and rebuilds the durable streak row, and applies the grace the API
 * shows: today is not over yet, so a run that ended yesterday still counts
 * today. A run that ended two or more days ago is `0`.
 */
export function createLearningStreakService({
  database,
  clock = systemClock,
}: {
  database: Kysely<Database>;
  clock?: Clock;
}) {
  /**
   * Rebuilds the durable row from the ledger. Pass the transaction executor
   * when the accrual that qualifies the day is still uncommitted, so the
   * rebuild sees it and lands in the same commit.
   */
  async function rebuild(
    userId: string,
    executor: DatabaseExecutor = database,
  ): Promise<LearningStreakSnapshot> {
    return await repository.rebuildUserLearningStreak(
      executor,
      userId,
      clock.now(),
    );
  }

  async function getRaw(userId: string): Promise<LearningStreakSnapshot> {
    const existing = await repository.findUserLearningStreak(database, userId);
    if (existing && !existing.stale) return existing.snapshot;
    return await rebuild(userId);
  }

  /**
   * The streak as the API presents it. `localToday` is passed by callers
   * that already have the SQL-calculated local day, so a DST edge cannot
   * make the grace disagree with the ledger.
   */
  async function getSnapshot(
    userId: string,
    options: { localToday?: string } = {},
  ): Promise<LearningStreakSnapshot> {
    const row = await getRaw(userId);
    let today = options.localToday;
    if (!today) {
      const settings = await progressRepository.findUserLearningSettings(
        database,
        userId,
      );
      today = localDateInZone(clock.now(), settings?.time_zone ?? "UTC");
      if (settings?.accrual_floor_date) {
        const floor = dateString(settings.accrual_floor_date);
        if (floor > today) today = floor;
      }
    }
    const stillAlive =
      row.lastQualifiedDate !== null &&
      row.lastQualifiedDate >= previousDay(today);
    // A run that ended two or more days ago is no longer current: report it
    // as 0 with no start date, even though the durable row still remembers
    // the last run it saw.
    return stillAlive
      ? { ...row }
      : {
          ...row,
          currentStreakDays: 0,
          currentStreakStartDate: null,
        };
  }

  return { rebuild, getRaw, getSnapshot };
}

export type LearningStreakService = ReturnType<
  typeof createLearningStreakService
>;
