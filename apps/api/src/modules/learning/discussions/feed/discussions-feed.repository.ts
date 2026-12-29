import type { DatabaseExecutor } from "@veolms/database";
import type { LessonDiscussionSort } from "@veolms/contracts";
import { sql } from "kysely";
import { exactCursorTimestamp } from "../../../../lib/keyset.ts";
import { containsPattern } from "../../../../lib/like-pattern.ts";
import { toDate } from "../shared/discussion.utils.ts";
import { discussionVisibilityPredicate } from "../shared/discussion.visibility.ts";
import {
  fuzzyMatchesAny,
  termFromContainsPattern,
} from "../../../../lib/fuzzy-search.ts";

export const FEED_SOURCE_RANK = {
  note: 1,
  thread: 2,
} as const;

export type FeedSourceType = keyof typeof FEED_SOURCE_RANK;

export interface FeedCandidate {
  entityId: string;
  sourceType: FeedSourceType;
  sourceRank: number;
  createdAt: Date;
  score: number;
}

export interface FeedCandidateOptions {
  academyId: string;
  courseId: string;
  lessonId: string;
  /** Thread kinds to include; none leaves threads out of the feed. */
  threadKinds: readonly ("comment" | "question")[];
  includeNotes: boolean;
  /** Whose private and unlisted posts are visible; nobody's when absent. */
  viewerUserId: string | null | undefined;
  mine: boolean;
  /** Text to find, as typed; none lists everything. */
  search?: string;
  sort: LessonDiscussionSort;
  /**
   * `exclude` leaves pinned threads out (they are listed on their own, above
   * the feed); `only` lists just them, newest pin first, with no notes.
   */
  pinned?: "exclude" | "only";
  cursor?: {
    entityId: string;
    sourceRank: number;
    createdAt: Date;
    score: number;
  };
  limit: number;
}

export interface DiscussionsFeedRepository {
  /**
   * One page (plus one row) of a lesson's threads and notes as a single
   * ordered stream of ids; the posts themselves are loaded by their owners.
   */
  listCandidates(
    db: DatabaseExecutor,
    options: FeedCandidateOptions,
  ): Promise<FeedCandidate[]>;

  /**
   * The replies under these threads that a search found (by their words or
   * their author's name), by thread, oldest first. A thread is in the
   * results when one of them matched, and the page shows them.
   */
  listSearchMatchedReplyIds(
    db: DatabaseExecutor,
    threadIds: readonly string[],
    search: string,
  ): Promise<Map<string, string[]>>;
}

/** At most this many matching replies are named per thread. */
const MATCHED_REPLIES_PER_THREAD = 20;

/**
 * The member in `userIdColumn` is named (display name or username) like the
 * pattern. Unlike the hub's search, an email is never matched: guests read
 * this feed, and a search must not tell them whose address posted here.
 */
function authorNamedSql(userIdColumn: string, pattern: string) {
  return sql<boolean>`exists (
    select 1 from users su
    where su.id = ${sql.ref(userIdColumn)}
      and su.is_deleted = false
      and (
        lower(su.display_name) like ${pattern}
        or lower(su.username) like ${pattern}
        or ${fuzzyMatchesAny(termFromContainsPattern(pattern), [
          sql.ref("su.display_name"),
          sql.ref("su.username"),
        ])}
      )
  )`;
}

/** A reply's words, or its author's name. */
function replySearchSql(pattern: string) {
  return sql<boolean>`(
    lower(sr.plain_text) like ${pattern}
    or ${authorNamedSql("sr.user_id", pattern)}
  )`;
}

/** The thread's own words, its replies' words, or any of their authors. */
function threadSearchSql(pattern: string) {
  return sql<boolean>`(
    lower(coalesce(t.title, '')) like ${pattern}
    or ${fuzzyMatchesAny(termFromContainsPattern(pattern), [sql.ref("t.title")])}
    or lower(t.plain_text) like ${pattern}
    or ${authorNamedSql("t.user_id", pattern)}
    or exists (
      select 1 from learning_replies sr
      where sr.thread_id = t.id
        and sr.status = 'active'
        and ${replySearchSql(pattern)}
    )
  )`;
}

function noteSearchSql(pattern: string) {
  return sql<boolean>`(
    lower(coalesce(n.title, '')) like ${pattern}
    or ${fuzzyMatchesAny(termFromContainsPattern(pattern), [sql.ref("n.title")])}
    or lower(n.plain_text) like ${pattern}
    or ${authorNamedSql("n.user_id", pattern)}
  )`;
}

export function createDiscussionsFeedRepository(): DiscussionsFeedRepository {
  return {
    async listSearchMatchedReplyIds(db, threadIds, search) {
      const matched = new Map<string, string[]>();
      if (threadIds.length === 0 || !search.trim()) return matched;
      const pattern = containsPattern(search);
      const result = await sql<{ id: string; threadId: string }>`
        select ranked.id, ranked."threadId"
        from (
          select
            sr.id,
            sr.thread_id as "threadId",
            row_number() over (
              partition by sr.thread_id order by sr.created_at, sr.id
            ) as position
          from learning_replies sr
          where sr.thread_id in (${sql.join(threadIds.map((id) => sql`${id}`))})
            and sr.status = 'active'
            and ${replySearchSql(pattern)}
        ) as ranked
        where ranked.position <= ${MATCHED_REPLIES_PER_THREAD}
        order by ranked."threadId", ranked.position
      `.execute(db);
      for (const row of result.rows) {
        const ids = matched.get(row.threadId) ?? [];
        ids.push(row.id);
        matched.set(row.threadId, ids);
      }
      return matched;
    },

    async listCandidates(db, options) {
      const sources = [];
      const kinds = options.threadKinds;
      const searchPattern = options.search
        ? containsPattern(options.search)
        : null;

      if (kinds.length > 0) {
        const kindPredicate = sql` t.kind in (${sql.join(
          kinds.map((kind) => sql`${kind}`),
          sql`, `,
        )})`;
        sources.push(sql`
      select
        t.id as "entityId",
        'thread'::text as "sourceType",
        ${FEED_SOURCE_RANK.thread}::int as "sourceRank",
        t.created_at as "createdAt",
        (coalesce(t.likes_count, 0) + coalesce(t.replies_count, 0))::int as score
      from learning_threads as t
      where t.academy_id = ${options.academyId}
        and t.course_id = ${options.courseId}
        and t.lesson_id = ${options.lessonId}
        and t.status = 'active'
        and t.question_assignment_id is null
        and ${kindPredicate}
        and ${discussionVisibilityPredicate(
          "t",
          options.viewerUserId,
          options.mine,
        )}
        ${searchPattern ? sql`and ${threadSearchSql(searchPattern)}` : sql``}
        ${
          options.pinned === "exclude"
            ? sql`and t.pinned_at is null`
            : options.pinned === "only"
              ? sql`and t.pinned_at is not null`
              : sql``
        }
    `);
      }

      if (options.pinned === "only") {
        if (sources.length === 0) return [];
        const pinnedRows = await sql<FeedCandidate>`
    select feed.*
    from (${sources[0]}) as feed
    join learning_threads as pt on pt.id = feed."entityId"
    order by pt.pinned_at desc, feed."entityId" desc
    limit ${options.limit}
  `.execute(db);
        return pinnedRows.rows.map((row) => ({
          ...row,
          createdAt: toDate(row.createdAt),
          sourceRank: Number(row.sourceRank),
          score: Number(row.score),
        }));
      }

      if (options.includeNotes) {
        sources.push(sql`
      select
        n.id as "entityId",
        'note'::text as "sourceType",
        ${FEED_SOURCE_RANK.note}::int as "sourceRank",
        n.created_at as "createdAt",
        coalesce(n.likes_count, 0)::int as score
      from learning_notes as n
      where n.academy_id = ${options.academyId}
        and n.course_id = ${options.courseId}
        and n.lesson_id = ${options.lessonId}
        and ${discussionVisibilityPredicate(
          "n",
          options.viewerUserId,
          options.mine,
        )}
        ${searchPattern ? sql`and ${noteSearchSql(searchPattern)}` : sql``}
    `);
      }

      if (sources.length === 0) return [];

      const cursor = options.cursor;
      // The cursor row is a thread or a note; read its exact timestamp back.
      const cursorCreatedAt = cursor
        ? exactCursorTimestamp(
            ["learning_threads", "learning_notes"],
            "created_at",
            cursor.entityId,
            cursor.createdAt,
          )
        : undefined;
      const cursorWhere = cursor
        ? options.sort === "top"
          ? sql`where (
          score < ${cursor.score}
          or (
            score = ${cursor.score}
            and "createdAt" > ${cursorCreatedAt}
          )
          or (
            score = ${cursor.score}
            and "createdAt" = ${cursorCreatedAt}
            and "sourceRank" < ${cursor.sourceRank}
          )
          or (
            score = ${cursor.score}
            and "createdAt" = ${cursorCreatedAt}
            and "sourceRank" = ${cursor.sourceRank}
            and "entityId" < ${cursor.entityId}::uuid
          )
        )`
          : options.sort === "oldest"
            ? sql`where (
          "createdAt" > ${cursorCreatedAt}
          or (
            "createdAt" = ${cursorCreatedAt}
            and "sourceRank" > ${cursor.sourceRank}
          )
          or (
            "createdAt" = ${cursorCreatedAt}
            and "sourceRank" = ${cursor.sourceRank}
            and "entityId" > ${cursor.entityId}::uuid
          )
        )`
            : sql`where (
          "createdAt" < ${cursorCreatedAt}
          or (
            "createdAt" = ${cursorCreatedAt}
            and "sourceRank" < ${cursor.sourceRank}
          )
          or (
            "createdAt" = ${cursorCreatedAt}
            and "sourceRank" = ${cursor.sourceRank}
            and "entityId" < ${cursor.entityId}::uuid
          )
        )`
        : sql``;

      // Top: the most liked first, and among equally liked ones the oldest
      // first: the first things said about a lesson, which is what a lesson
      // whose discussions have no likes yet opens with.
      // Oldest: the newest order turned round, the first said first.
      const orderBy =
        options.sort === "top"
          ? sql`order by score desc, "createdAt" asc, "sourceRank" desc, "entityId" desc`
          : options.sort === "oldest"
            ? sql`order by "createdAt" asc, "sourceRank" asc, "entityId" asc`
            : sql`order by "createdAt" desc, "sourceRank" desc, "entityId" desc`;

      const result = await sql<FeedCandidate>`
    select *
    from (${sql.join(sources, sql` union all `)}) as feed
    ${cursorWhere}
    ${orderBy}
    limit ${options.limit + 1}
  `.execute(db);

      return result.rows.map((row) => ({
        ...row,
        createdAt: toDate(row.createdAt),
        sourceRank: Number(row.sourceRank),
        score: Number(row.score),
      }));
    },
  };
}
