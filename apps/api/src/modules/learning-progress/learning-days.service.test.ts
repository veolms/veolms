import assert from "node:assert/strict";
import { test } from "node:test";
import type { Database } from "@veolms/database";
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
  type QueryResult,
} from "kysely";

import { createLearningDays } from "./learning-days.service.ts";

const day = (date: string, seconds: number, goalMinutes: number | null) => ({
  activity_date: date,
  seconds,
  goal_minutes: goalMinutes,
});

function fakeDatabase(tables: {
  settings?: { time_zone: string; daily_goal_minutes: number | null };
  days: ReturnType<typeof day>[];
}) {
  const asked: unknown[][] = [];
  const answer = ({ sql, parameters }: CompiledQuery): unknown[] => {
    if (sql.includes("progress_shared"))
      return tables.settings
        ? [{ today: "2026-12-24", ...tables.settings }]
        : [];
    if (sql.includes('from "user_learning_settings"'))
      return tables.settings ? [tables.settings] : [];
    if (sql.includes("user_learning_streaks"))
      return [
        {
          current_streak_days: 4,
          best_streak_days: 9,
          last_qualified_date: "2026-12-23",
          total_qualified_days: 12,
          stale: false,
        },
      ];
    if (sql.includes("from learning_daily_activity")) {
      asked.push([...parameters]);
      return tables.days;
    }
    return [{ today: "2026-12-24" }];
  };
  class Driver extends DummyDriver {
    override async acquireConnection() {
      return {
        async *streamQuery() {},
        executeQuery: async <R>(query: CompiledQuery) =>
          ({ rows: answer(query) }) as QueryResult<R>,
      };
    }
  }
  const database = new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new Driver(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
  return { database, asked };
}

void test("each day is judged by the goal it kept, else the learner's own", async () => {
  const { database, asked } = fakeDatabase({
    settings: { time_zone: "Asia/Kolkata", daily_goal_minutes: 60 },
    days: [
      day("2026-12-22", 1800, 30),
      day("2026-12-23", 3599, null),
      day("2026-12-24", 2400, 45),
    ],
  });
  const read = await createLearningDays({ database }).read("u1", {
    from: "2026-12-01",
    to: "2026-12-31",
  });
  assert.equal(read.today, "2026-12-24");
  assert.equal(read.timeZone, "Asia/Kolkata");
  assert.equal(read.goalSeconds, 45 * 60);
  assert.equal(read.streak, 4);
  assert.deepEqual(
    [...read.days].map(([date, value]) => [date, value.goalMet]),
    [
      ["2026-12-22", true],
      ["2026-12-23", false],
      ["2026-12-24", false],
    ],
  );
  assert.ok(asked[0]?.includes("2026-12-01"));
});

void test("with nothing stored and no range: today on UTC with the default goal", async () => {
  const { database, asked } = fakeDatabase({ days: [] });
  const read = await createLearningDays({ database }).read("u1");
  assert.equal(read.timeZone, "UTC");
  assert.equal(read.goalSeconds, 3600);
  assert.equal(read.days.size, 0);
  assert.deepEqual(asked[0]?.slice(-2), ["2026-12-24", "2026-12-24"]);
});
