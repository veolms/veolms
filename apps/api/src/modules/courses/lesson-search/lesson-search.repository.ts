import { sql, type Insertable } from "kysely";
import type { DatabaseExecutor, LessonSegmentTable } from "@veolms/database";

/**
 * Takes one subtitle track whose file is not the one last read, and holds it
 * until `retryAt`: no other server takes it meanwhile, and it is tried again
 * then unless `replacePieces` says it was read.
 */
export async function claimUnreadSubtitle(
  database: DatabaseExecutor,
  now: Date,
  retryAt: Date,
) {
  return await database
    .updateTable("lesson_subtitles")
    .set({ search_retry_at: retryAt })
    .where("id", "=", (eb) =>
      eb
        .selectFrom("lesson_subtitles")
        .select("id")
        .whereRef("storage_key", "is distinct from", "search_read_key")
        .where((or) =>
          or.or([
            or("search_retry_at", "is", null),
            or("search_retry_at", "<=", now),
          ]),
        )
        .orderBy("created_at")
        .orderBy("id")
        .limit(1)
        .forUpdate()
        .skipLocked(),
    )
    .returning(["id", "lesson_id", "storage_key"])
    .executeTakeFirst();
}

/** The track as it is now, held until the transaction ends. */
export async function lockSubtitle(database: DatabaseExecutor, id: string) {
  return await database
    .selectFrom("lesson_subtitles")
    .select(["id", "lesson_id", "media_asset_id", "language"])
    .where("id", "=", id)
    .forUpdate()
    .executeTakeFirst();
}

/** Puts a track's pieces in place of the ones it had. */
export async function replacePieces(
  database: DatabaseExecutor,
  subtitleId: string,
  readKey: string,
  rows: Insertable<LessonSegmentTable>[],
) {
  await database
    .deleteFrom("lesson_segments")
    .where("subtitle_id", "=", subtitleId)
    .execute();
  if (rows.length > 0)
    await database
      .insertInto("lesson_segments")
      .values(
        rows.map((row) => ({
          ...row,
          words: sql<string>`${row.words}::tsvector`,
        })),
      )
      .execute();
  await database
    .updateTable("lesson_subtitles")
    .set({ search_read_key: readKey, search_retry_at: null })
    .where("id", "=", subtitleId)
    .execute();
}
