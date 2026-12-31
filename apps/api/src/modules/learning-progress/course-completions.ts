import { runBackgroundScopes } from "@veolms/api-core";
import type { Database, DatabaseExecutor } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import { sql, type Kysely } from "kysely";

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
          .where("users.is_deleted", "=", false)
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

const FILL_LEARNERS = 500;

/**
 * Notes the courses the next learners finished before this table existed.
 * True while there are more. One process at a time; each batch is a
 * transaction of its own and remembers how far it got.
 */
export async function fillCourseCompletions(
  database: Kysely<Database>,
  learners = FILL_LEARNERS,
): Promise<boolean> {
  return await database.transaction().execute(async (trx) => {
    const fill = await trx
      .selectFrom("course_completion_fill")
      .select("last_user_id")
      .where("finished_at", "is", null)
      .where("starts_at", "<=", sql<Date>`now()`)
      .forUpdate()
      .skipLocked()
      .executeTakeFirst();
    if (!fill) return false;
    const lastUserId = await fillBatch(trx, fill.last_user_id, learners);
    await trx
      .updateTable("course_completion_fill")
      .set(
        lastUserId
          ? { last_user_id: lastUserId }
          : { finished_at: sql<Date>`now()` },
      )
      .execute();
    return lastUserId !== null;
  });
}

/** Returns the batch's last learner, or null when none are left. */
async function fillBatch(
  transaction: DatabaseExecutor,
  afterUserId: string | null,
  learners: number,
): Promise<string | null> {
  // Learner by learner through the index, not `distinct` over the table.
  const { rows } = await sql<{ user_id: string }>`
    with recursive batch as (
      (select user_id, 1 as n from learning_progress
        where ${afterUserId}::uuid is null or user_id > ${afterUserId}::uuid
        order by user_id limit 1)
      union all
      (select next.user_id, batch.n + 1
        from batch cross join lateral (
          select user_id from learning_progress
          where user_id > batch.user_id
          order by user_id limit 1
        ) next
        where batch.n < ${learners})
    )
    select user_id from batch order by user_id
  `.execute(transaction);
  if (rows.length === 0) return null;
  // The day it was finished is not known: the last change to its progress
  // is the nearest there is.
  await sql`
    insert into course_completions (user_id, course_id, completed_at)
    select done.user_id, done.course_id, done.at
    from (
      select progress.user_id, progress.course_id, count(*) as lessons,
        max(progress.updated_at) as at
      from learning_progress progress
      join course_lessons lesson
        on lesson.id = progress.lesson_id
        and lesson.course_id = progress.course_id
        and lesson.is_published
        and lesson.deleted_at is null
      where progress.user_id = any(${rows.map((row) => row.user_id)}::uuid[])
        and progress.progress_percent >= 99.5
      group by progress.user_id, progress.course_id
    ) done
    where done.lessons = (
      select count(*) from course_lessons lesson
      where lesson.course_id = done.course_id
        and lesson.is_published
        and lesson.deleted_at is null
    )
    on conflict do nothing
  `.execute(transaction);
  return rows.at(-1)!.user_id;
}

const FILL_CHECK_MS = 60_000;
const FILL_PAUSE_MS = 100;

/** Runs the one-time fill in the background, then stops for good. */
export function startCourseCompletionFill({
  database,
  logger,
}: {
  database: Kysely<Database>;
  logger: FastifyBaseLogger;
}): () => Promise<void> {
  let isStopped = false;
  let running: Promise<void> | null = null;

  async function run(): Promise<void> {
    const left = await runBackgroundScopes(
      "course-completion-fill",
      async () => {
        while (!isStopped && (await fillCourseCompletions(database))) {
          await new Promise((resolve) => setTimeout(resolve, FILL_PAUSE_MS));
        }
        const unfinished = await database
          .selectFrom("course_completion_fill")
          .select("starts_at")
          .where("finished_at", "is", null)
          .executeTakeFirst();
        return unfinished !== undefined;
      },
    );
    if (!left.includes(true)) clearInterval(timer);
  }

  const check = () => {
    running ??= run()
      .catch((error: unknown) =>
        logger.error(
          { err: error, job: "course-completion-fill" },
          "Noting the courses finished before did not succeed yet",
        ),
      )
      .finally(() => {
        running = null;
      });
  };
  const timer = setInterval(check, FILL_CHECK_MS);
  timer.unref();
  check();

  return async () => {
    isStopped = true;
    clearInterval(timer);
    await running;
  };
}
