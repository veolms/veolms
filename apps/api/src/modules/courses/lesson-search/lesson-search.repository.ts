import { sql, type Insertable } from "kysely";
import type { DatabaseExecutor, LessonSegmentTable } from "@veolms/database";

import { PIECE_SECONDS } from "./lesson-pieces.ts";
import type { SearchQuery } from "./lesson-search-words.ts";

const anotherFile = sql<boolean>`storage_key is distinct from search_checked_key`;

/**
 * Takes one subtitle track that has another file than at the last look, or
 * whose time to be looked at again has come. No other server takes it
 * meanwhile. Unless `markRead` follows, the look counts as failed: the next
 * one comes after 10 minutes, then 20, 40 and so on, up to a day.
 */
export async function claimSubtitle(database: DatabaseExecutor, now: Date) {
  return await database
    .updateTable("lesson_subtitles")
    .set({
      search_checked_key: sql`storage_key`,
      search_read_version: sql`case when ${anotherFile} then null else search_read_version end`,
      search_failures: sql`case when ${anotherFile} then 1 else search_failures + 1 end`,
      search_check_at: sql`${now}::timestamptz + least(
        interval '1 day',
        interval '10 minutes' * power(
          2, case when ${anotherFile} then 0 else least(search_failures, 8) end
        )
      )`,
    })
    .where("id", "=", (eb) => {
      const next = eb
        .selectFrom("lesson_subtitles")
        .select("id")
        .limit(1)
        .forUpdate()
        .skipLocked();
      // Two questions, not one with "or": each has an index of its own, and
      // the second is asked only when there is no new file.
      return eb.fn.coalesce(
        next.where(anotherFile).orderBy("created_at").orderBy("id"),
        next.where("search_check_at", "<=", now).orderBy("search_check_at"),
      );
    })
    .returning(["id", "lesson_id", "storage_key", "search_read_version"])
    .executeTakeFirst();
}

/** The search holds this version of the track's file now. */
export async function markRead(
  database: DatabaseExecutor,
  subtitleId: string,
  version: string,
  nextCheck: Date,
) {
  await database
    .updateTable("lesson_subtitles")
    .set({
      search_read_version: version,
      search_failures: 0,
      search_check_at: nextCheck,
    })
    .where("id", "=", subtitleId)
    .execute();
}

/** The track as it is now, held until the transaction ends. */
export async function lockSubtitle(database: DatabaseExecutor, id: string) {
  return await database
    .selectFrom("lesson_subtitles")
    .select(["id", "lesson_id", "media_asset_id", "language", "storage_key"])
    .where("id", "=", id)
    .forUpdate()
    .executeTakeFirst();
}

/** Puts a track's pieces in place of the ones it had. */
export async function replacePieces(
  database: DatabaseExecutor,
  subtitleId: string,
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
}

export interface FoundMoment {
  lesson_id: string;
  language: string;
  start_seconds: number;
  end_seconds: number;
  body: string;
  /** Moments found in all, those left out of the answer included. */
  found: number;
}

/**
 * The moments of these lessons where the words are said, in the lessons'
 * order. Only the video a lesson has now is searched.
 *
 * A lesson with subtitles in two languages says the same twice, a little
 * apart: where both are found within a minute of each other, English (or
 * else the first language by its tag) is the one shown.
 */
export async function findMoments(
  database: DatabaseExecutor,
  input: {
    lessonIds: readonly string[];
    query: SearchQuery;
    perLesson: number;
    limit: number;
  },
): Promise<FoundMoment[]> {
  const lessonIds = sql`${input.lessonIds}::uuid[]`;
  const { rows } = await sql<FoundMoment>`
    with hits as materialized (
      select
        segment.id,
        segment.lesson_id,
        segment.start_seconds,
        floor(segment.start_seconds / ${PIECE_SECONDS}::int) as minute,
        (segment.language !~* '^en(-|$)')::int || segment.language
          as language_order
      from lesson_segments as segment
      inner join course_lessons as lesson
        on lesson.id = segment.lesson_id
        and lesson.content_media_id = segment.media_asset_id
      where segment.lesson_id = any(${lessonIds})
        and lesson.content_type <> 'document'
        and lesson.deleted_at is null
        and segment.words @@ ${input.query.all}::tsquery
        and segment.words @@ ${input.query.own}::tsquery
    ),
    moments as (
      select
        hit.id,
        row_number() over (
          partition by hit.lesson_id order by hit.start_seconds, hit.id
        ) as place,
        (count(*) over ())::int as found
      from hits as hit
      where not exists (
        select 1 from hits as other
        where other.lesson_id = hit.lesson_id
          and other.language_order < hit.language_order
          and abs(other.minute - hit.minute) <= 1
      )
    )
    select
      segment.lesson_id,
      segment.language,
      segment.start_seconds,
      segment.end_seconds,
      segment.body,
      moments.found
    from moments
    inner join lesson_segments as segment on segment.id = moments.id
    where moments.place <= ${input.perLesson}
    order by
      array_position(${lessonIds}, segment.lesson_id),
      segment.start_seconds
    limit ${input.limit}
  `.execute(database);
  return rows;
}
