import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { recordWebhookEvents } from "../outgoing-webhooks/index.ts";
import { countCourseCompletion } from "./learning-progress.repository.ts";

/**
 * Who finished which course (`course_completions`), kept for good. It is
 * what makes the `course.completed` webhook a thing that happens once: a
 * learner who finished last year and watches a lesson again is in the table
 * already. So it is written also while no webhook exists.
 */

/** After a lesson is finished: notes the course, if that was the last one. */
export async function noteCourseCompletion(
  database: Kysely<Database>,
  userId: string,
  courseId: string,
): Promise<void> {
  const { totalLessons, completedLessons } = await countCourseCompletion(
    database,
    userId,
    courseId,
  );
  if (totalLessons === 0 || completedLessons < totalLessons) return;
  await database.transaction().execute(async (trx) => {
    const inserted = await trx
      .insertInto("course_completions")
      .columns(["user_id", "course_id"])
      // Both may have been deleted since the lesson was finished.
      .expression(
        trx
          .selectFrom(["users", "courses"])
          .select(["users.id as user_id", "courses.id as course_id"])
          .where("users.id", "=", userId)
          .where("courses.id", "=", courseId),
      )
      .onConflict((oc) => oc.doNothing())
      .returning("user_id")
      .executeTakeFirst();
    if (!inserted) return;
    // Until the courses finished before are all in, one of them would look
    // new here: it is saved, without telling anyone.
    const fill = await trx
      .selectFrom("course_completion_fill")
      .select("finished_at")
      .executeTakeFirst();
    if (fill && !fill.finished_at) return;
    await recordWebhookEvents(trx, "course.completed", [
      {
        dedupeKey: `course.completed:${userId}:${courseId}`,
        userId,
        courseId,
        facts: {},
      },
    ]);
  });
}
