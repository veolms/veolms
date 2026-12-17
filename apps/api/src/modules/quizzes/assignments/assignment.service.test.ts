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
      { id: "owner", roles: [] },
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
