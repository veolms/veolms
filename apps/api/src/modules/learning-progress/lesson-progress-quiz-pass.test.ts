import assert from "node:assert/strict";
import { test } from "node:test";
import type { Database } from "@veolms/database";
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from "kysely";
import { createLessonProgressResetService } from "./lesson-progress-reset.service.ts";

const LESSON = "11111111-1111-4111-8111-111111111111";
const LEARNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

/** A database that runs nothing and records the statements it is given. */
function recordingDatabase() {
  const statements: { sql: string; parameters: readonly unknown[] }[] = [];
  const database = new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    log: (event) => {
      statements.push({
        sql: event.query.sql,
        parameters: event.query.parameters,
      });
    },
  });
  return { database, statements };
}

async function clearFor(passedLearnerIds: string[]) {
  const { database, statements } = recordingDatabase();
  const service = createLessonProgressResetService({
    database,
    quizCompletionService: {
      listLearnerIdsWhoPassedLesson: () => Promise.resolve(passedLearnerIds),
    },
  });
  await service.clearQuizLessonForLearner(database, LEARNER, LESSON);
  return statements;
}

await test("a learner who lost their only pass has the quiz lesson cleared", async () => {
  const statements = await clearFor([OTHER]);
  assert.equal(statements.length, 1);
  assert.equal(
    statements[0]?.sql,
    'delete from "learning_progress" where "user_id" = $1 and "lesson_id" = $2',
  );
  assert.deepEqual(statements[0]?.parameters, [LEARNER, LESSON]);
});

await test("a learner with another attempt that still passes keeps the lesson", async () => {
  const statements = await clearFor([LEARNER]);
  assert.equal(statements.length, 0);
});
