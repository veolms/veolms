import type {
  DatabaseExecutor,
  LessonConfusionSummaryTable,
} from "@veolms/database";
import { sql, type Insertable, type Selectable } from "kysely";

/** One comment or question under a lecture, with its replies. */
export interface LessonComment {
  id: string;
  kind: "comment" | "question";
  title: string | null;
  text: string;
  likes: number;
  userId: string;
  createdAt: Date;
  replies: {
    id: string;
    text: string;
    userId: string;
    /** Who it answers: named in it, even when their own reply is not read. */
    replyToUserId?: string | null;
  }[];
}

const KINDS = ["comment", "question"] as const;
/** Replies read for one lecture: about five for each thread read. */
const REPLIES_PER_THREAD = 5;

/**
 * What everyone on the course can read under a lecture: public comments and
 * questions that are neither hidden nor deleted. Private and unlisted
 * entries and personal notes are never read.
 */
function publicThreads(
  database: DatabaseExecutor,
  courseId: string,
  lessonId: string,
) {
  return (
    database
      .selectFrom("learning_threads")
      .where("course_id", "=", courseId)
      .where("lesson_id", "=", lessonId)
      // A post about one coding problem can hold its solution.
      .where("question_assignment_id", "is", null)
      .where("status", "=", "active")
      .where("visibility", "=", "public")
      .where("kind", "in", [...KINDS])
  );
}

/** A lecture's comments, the most liked and answered first, then the newest. */
export async function listLessonComments(
  database: DatabaseExecutor,
  courseId: string,
  lessonId: string,
  limit: number,
): Promise<LessonComment[]> {
  const threads = await publicThreads(database, courseId, lessonId)
    .select([
      "id",
      "kind",
      "title",
      "plain_text",
      "likes_count",
      "user_id",
      "created_at",
    ])
    .orderBy(sql`likes_count + replies_count`, "desc")
    .orderBy("created_at", "desc")
    .limit(limit)
    .execute();
  if (threads.length === 0) return [];

  const replies = await database
    .selectFrom("learning_replies")
    .select(["id", "thread_id", "plain_text", "user_id", "reply_to_user_id"])
    .where(
      "thread_id",
      "in",
      threads.map((thread) => thread.id),
    )
    .where("status", "=", "active")
    .orderBy("likes_count", "desc")
    .orderBy("created_at")
    .limit(limit * REPLIES_PER_THREAD)
    .execute();
  const repliesOf = new Map<string, LessonComment["replies"]>();
  for (const reply of replies) {
    const list = repliesOf.get(reply.thread_id) ?? [];
    list.push({
      id: reply.id,
      text: reply.plain_text,
      userId: reply.user_id,
      replyToUserId: reply.reply_to_user_id,
    });
    repliesOf.set(reply.thread_id, list);
  }

  return threads.map((thread) => ({
    id: thread.id,
    kind: thread.kind as LessonComment["kind"],
    title: thread.title,
    text: thread.plain_text,
    likes: thread.likes_count,
    userId: thread.user_id,
    createdAt: thread.created_at,
    replies: repliesOf.get(thread.id) ?? [],
  }));
}

/** How many comments and questions a lecture has now. */
export async function countLessonComments(
  database: DatabaseExecutor,
  courseId: string,
  lessonId: string,
): Promise<number> {
  const row = await publicThreads(database, courseId, lessonId)
    .select(sql<string>`count(*)`.as("comments"))
    .executeTakeFirst();
  return Number(row?.comments ?? 0);
}

/** People mentioned in these comments and replies: their names go too. */
export async function listMentionedUserIds(
  database: DatabaseExecutor,
  sourceIds: readonly string[],
): Promise<string[]> {
  if (sourceIds.length === 0) return [];
  const rows = await database
    .selectFrom("learning_mentions")
    .select("mentioned_user_id")
    .distinct()
    .where("source_id", "in", [...sourceIds])
    .where("source_type", "in", ["thread", "reply"])
    .execute();
  return rows.map((row) => row.mentioned_user_id);
}

export async function findSummary(
  database: DatabaseExecutor,
  lessonId: string,
): Promise<Selectable<LessonConfusionSummaryTable> | undefined> {
  return await database
    .selectFrom("lesson_confusion_summaries")
    .selectAll()
    .where("lesson_id", "=", lessonId)
    .executeTakeFirst();
}

export async function deleteSummary(
  database: DatabaseExecutor,
  lessonId: string,
): Promise<void> {
  await database
    .deleteFrom("lesson_confusion_summaries")
    .where("lesson_id", "=", lessonId)
    .execute();
}

/** Stores a lecture's summary in place of the one before; built now. */
export async function saveSummary(
  database: DatabaseExecutor,
  values: Insertable<LessonConfusionSummaryTable>,
): Promise<void> {
  const { lesson_id: _lessonId, built_at: _builtAt, ...changes } = values;
  await database
    .insertInto("lesson_confusion_summaries")
    .values(values)
    .onConflict((conflict) =>
      conflict
        .column("lesson_id")
        .doUpdateSet({ ...changes, built_at: sql`current_timestamp` }),
    )
    .execute();
}
