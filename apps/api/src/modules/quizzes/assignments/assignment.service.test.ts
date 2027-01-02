import assert from "node:assert/strict";
import { test } from "node:test";

import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";

import type { QuizServiceOptions } from "../shared/quiz.types.ts";
import { createAssignmentService } from "./assignment.service.ts";

const STOP = new Error("stop after the lookups");

void test("assign inside a caller's transaction looks the course and lesson up there, not on a second connection", async () => {
  // A restore holds a connection while it attaches each link: a lookup on
  // the pool's other connections could wait for one that never frees up.
  const pool = new Proxy(
    {},
    {
      get(_target, property) {
        throw new Error(`the pool was used (${String(property)})`);
      },
    },
  ) as Kysely<Database>;
  const trx = {
    // The first query after the course and lesson lookups ends the run.
    selectFrom() {
      throw STOP;
    },
  } as unknown as DatabaseExecutor;
  const seen: Record<string, unknown> = {};
  const service = createAssignmentService({
    database: pool,
    getAcademyId: async () => null,
    courseService: {
      findCourseById: async (_id: string, executor?: unknown) => {
        seen.course = executor;
        return { id: "course", creator_id: "owner" };
      },
      findLessonById: async (_c: string, _l: string, executor?: unknown) => {
        seen.lesson = executor;
        return { id: "lesson" };
      },
    },
  } as unknown as QuizServiceOptions);

  await assert.rejects(
    service.assign(
      { id: "owner", roles: ["instructor"] },
      "course",
      "lesson",
      { quizVersionId: "00000000-0000-4000-8000-000000000000" },
      { executor: trx, notify: false },
    ),
    STOP,
  );
  assert.equal(seen.course, trx);
  assert.equal(seen.lesson, trx);
});

/** A connection that answers each table with one canned row; `stopAt` ends the run. */
function canned(rows: Record<string, unknown>, stopAt: string) {
  return {
    selectFrom(table: string) {
      const chain: unknown = new Proxy(() => {}, {
        get(_target, method) {
          if (method === "executeTakeFirst" || method === "execute")
            return async () => {
              if (table === stopAt) throw STOP;
              return rows[table];
            };
          return () => chain;
        },
      });
      return chain;
    },
  } as unknown as DatabaseExecutor;
}

function assignWith(academyId: string | null | undefined) {
  let academyLookups = 0;
  const service = createAssignmentService({
    database: new Proxy(
      {},
      {
        get() {
          throw new Error("the pool was used");
        },
      },
    ) as Kysely<Database>,
    getAcademyId: async () => {
      academyLookups += 1;
      return "academy";
    },
    courseService: {
      findCourseById: async () => ({ id: "course", creator_id: "owner" }),
      findLessonById: async () => ({ id: "lesson" }),
    },
  } as unknown as QuizServiceOptions);
  const run = () =>
    service.assign(
      { id: "owner", roles: ["instructor"] },
      "course",
      "lesson",
      { quizVersionId: "00000000-0000-4000-8000-000000000000" },
      {
        executor: canned(
          {
            quiz_versions: { id: "v", quiz_id: "q", published_at: new Date() },
            quizzes: { id: "q", creator_id: "owner", academy_id: "academy" },
          },
          "quiz_assignments",
        ),
        notify: false,
        academyId,
      },
    );
  return { run, lookups: () => academyLookups };
}

void test("assign inside a caller's transaction takes the academy the caller already knows, instead of looking it up", async () => {
  const { run, lookups } = assignWith("academy");
  await assert.rejects(run(), STOP);
  assert.equal(lookups(), 0);
});

void test("assign still refuses a quiz of another academy than the one the caller passed", async () => {
  const { run } = assignWith("another");
  await assert.rejects(run(), { code: "ACADEMY_MISMATCH" });
});
