/**
 * An account that opens more than 100 different lessons in a day is written
 * in the server's log, with the numbers for the hour and the day. Nobody is
 * refused, and a lesson opened again counts once.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { sql } from "kysely";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
// After the setup, which points the API's config at the test database.
import { createLessonPlaybackRecorder } from "../../src/modules/learning-progress/lesson-playback.service.ts";

const flow = await startFlowApp();

await test("the 101st different lesson in a day is written down, and not before", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: Array.from({ length: 103 }, () => ({})),
  });
  const { userId } = await signedUpLearner(flow, "many_lessons");
  const written: unknown[] = [];
  const logger = { warn: (details: unknown) => void written.push(details) };
  const recorder = createLessonPlaybackRecorder({ database: flow.database });
  const open = (index: number, renewal = false) =>
    recorder.record(
      {
        userId,
        courseId: course.id,
        lessonId: course.lessons[index]!.id,
        tokenSeconds: 300,
        renewal,
      },
      logger as never,
    );

  for (let index = 0; index < 100; index += 1) await open(index);
  // One of them again, and a new token for it: still 100 lessons.
  await open(0);
  await open(0, true);
  assert.deepEqual(written, []);

  // Ninety of them some hours ago, and one the day before yesterday.
  await sql`update lesson_playback_records
    set last_at = now() - interval '5 hours'
    where user_id = ${userId}::uuid
      and lesson_id = any(${course.lessons.slice(0, 90).map(({ id }) => id)}::uuid[])`.execute(
    flow.database,
  );
  await sql`update lesson_playback_records
    set last_at = now() - interval '30 hours'
    where user_id = ${userId}::uuid
      and lesson_id = ${course.lessons[0]!.id}::uuid`.execute(flow.database);
  await open(100);
  assert.deepEqual(written, []);

  await open(101);
  assert.deepEqual(written, [{ userId, lessonsInHour: 12, lessonsInDay: 101 }]);
  // More of them the same day adds no line.
  await open(102);
  await open(101);
  assert.equal(written.length, 1);
});

test.after(async () => {
  await flow.close();
});
