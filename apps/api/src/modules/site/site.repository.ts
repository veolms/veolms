import type { Database, SitePageType } from "@veolms/database";
import { sql, type Kysely } from "kysely";

/**
 * The website builder's tables: `sites` (the look), `site_pages` (address,
 * draft, live HTML) and `site_page_versions` (content frozen at publish).
 */

/** PostgreSQL "unique_violation". */
const UNIQUE_VIOLATION = "23505";

/** How many published versions a page keeps; the live one is always kept. */
export const KEPT_VERSIONS = 30;

export function isDuplicateSlug(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === UNIQUE_VIOLATION &&
    "constraint" in error &&
    error.constraint === "site_pages_slug_key"
  );
}

export interface SitePageSummaryRow {
  id: string;
  slug: string;
  title: string;
  type: SitePageType;
  draftUpdatedAt: Date;
  draftRevision: number;
  draftIsLive: boolean;
  liveVersionId: string | null;
  livePublishedAt: Date | null;
  updatedAt: Date;
}

export interface SitePageRow extends SitePageSummaryRow {
  draft: Record<string, unknown>;
}

export interface SitePageVersionRow {
  id: string;
  number: number;
  publishedAt: Date;
}

const SUMMARY_COLUMNS = [
  "site_pages.id",
  "site_pages.slug",
  "site_pages.title",
  "site_pages.type",
  "site_pages.draft_updated_at",
  "site_pages.draft_revision",
  "site_pages.draft_is_live",
  "site_pages.live_version_id",
  "site_pages.updated_at",
] as const;

type SummarySelect = {
  id: string;
  slug: string;
  title: string;
  type: SitePageType;
  draft_updated_at: Date;
  draft_revision: number;
  draft_is_live: boolean;
  live_version_id: string | null;
  updated_at: Date;
  live_published_at: Date | null;
};

function toSummary(row: SummarySelect): SitePageSummaryRow {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    type: row.type,
    draftUpdatedAt: row.draft_updated_at,
    draftRevision: row.draft_revision,
    draftIsLive: row.draft_is_live,
    liveVersionId: row.live_version_id,
    livePublishedAt: row.live_published_at,
    updatedAt: row.updated_at,
  };
}

function selectSummaries(database: Kysely<Database>) {
  return database
    .selectFrom("site_pages")
    .leftJoin(
      "site_page_versions as live",
      "live.id",
      "site_pages.live_version_id",
    )
    .select([...SUMMARY_COLUMNS, "live.published_at as live_published_at"]);
}

// --- The look -------------------------------------------------------------

export interface LookRow {
  look: Record<string, unknown> | null;
  previousLook: Record<string, unknown> | null;
  lookAppliedAt: Date | null;
}

export async function findLook(database: Kysely<Database>): Promise<LookRow> {
  const row = await database
    .selectFrom("sites")
    .select(["look", "previous_look", "look_applied_at"])
    .executeTakeFirst();
  return {
    look: row?.look ?? null,
    previousLook: row?.previous_look ?? null,
    lookAppliedAt: row?.look_applied_at ?? null,
  };
}

/**
 * Saves the look. `previousLook` is what an undo puts back (null once it
 * has been used); `look_applied_at` is when this look was applied.
 */
export async function saveLook(
  database: Kysely<Database>,
  input: {
    look: unknown;
    previousLook: unknown;
    updatedBy: string | null;
  },
): Promise<void> {
  const look = JSON.stringify(input.look);
  const previousLook =
    input.previousLook === null ? null : JSON.stringify(input.previousLook);
  await database
    .insertInto("sites")
    .values({
      id: true,
      look,
      previous_look: previousLook,
      look_applied_at: sql`current_timestamp`,
      updated_by: input.updatedBy,
    })
    // By primary key name, not column: see platform-settings.repository.ts.
    .onConflict((conflict) =>
      conflict.constraint("sites_pkey").doUpdateSet({
        look,
        previous_look: previousLook,
        look_applied_at: sql`current_timestamp`,
        updated_by: input.updatedBy,
        updated_at: sql`current_timestamp`,
      }),
    )
    .execute();
}

// --- Pages ----------------------------------------------------------------

/** Every page, without drafts: the Website page's list. */
export async function listPages(
  database: Kysely<Database>,
): Promise<SitePageSummaryRow[]> {
  const rows = await selectSummaries(database)
    .where("site_pages.deleted_at", "is", null)
    .orderBy("site_pages.created_at", "asc")
    .execute();
  return rows.map(toSummary);
}

export async function findPage(
  database: Kysely<Database>,
  pageId: string,
): Promise<SitePageRow | null> {
  const row = await selectSummaries(database)
    .select("site_pages.draft")
    .where("site_pages.id", "=", pageId)
    .where("site_pages.deleted_at", "is", null)
    .executeTakeFirst();
  return row ? { ...toSummary(row), draft: row.draft } : null;
}

/** Every page's slug by id, for links between pages. */
export async function listPageSlugs(
  database: Kysely<Database>,
): Promise<Map<string, string>> {
  const rows = await database
    .selectFrom("site_pages")
    .select(["id", "slug"])
    .where("deleted_at", "is", null)
    .execute();
  return new Map(rows.map((row) => [row.id, row.slug]));
}

export async function insertPage(
  database: Kysely<Database>,
  input: {
    slug: string;
    title: string;
    type: SitePageType;
    draft: unknown;
    createdBy: string | null;
  },
): Promise<string> {
  const row = await database
    .insertInto("site_pages")
    .values({
      slug: input.slug,
      title: input.title,
      type: input.type,
      draft: JSON.stringify(input.draft),
      created_by: input.createdBy,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updatePageMeta(
  database: Kysely<Database>,
  pageId: string,
  input: { slug?: string; title?: string },
): Promise<boolean> {
  const result = await database
    .updateTable("site_pages")
    .set({
      ...(input.slug === undefined ? {} : { slug: input.slug }),
      ...(input.title === undefined ? {} : { title: input.title }),
      updated_at: sql`current_timestamp`,
    })
    .where("id", "=", pageId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

/**
 * Saves the draft unless another save landed since the edit started:
 * since `baseRevision`, or, from older clients, since `baseUpdatedAt`. One
 * statement, so the check and the write can't be split by another save.
 * Returns the new revision, or null when refused (or there is no such page).
 */
export async function saveDraft(
  database: Kysely<Database>,
  pageId: string,
  input: {
    draft: unknown;
    base: { revision: number } | { updatedAt: Date };
  },
): Promise<{ draftRevision: number; draftUpdatedAt: Date } | null> {
  let query = database
    .updateTable("site_pages")
    .set({
      draft: JSON.stringify(input.draft),
      draft_revision: sql`draft_revision + 1`,
      draft_updated_at: sql`clock_timestamp()`,
      draft_is_live: false,
      updated_at: sql`current_timestamp`,
    })
    .where("id", "=", pageId)
    .where("deleted_at", "is", null);
  query =
    "revision" in input.base
      ? query.where("draft_revision", "=", input.base.revision)
      : // Microseconds are lost on the way through JSON; compare at ms.
        query.where(
          sql<boolean>`date_trunc('milliseconds', draft_updated_at) = ${input.base.updatedAt}`,
        );
  const row = await query
    .returning(["draft_revision", "draft_updated_at"])
    .executeTakeFirst();
  return row
    ? {
        draftRevision: row.draft_revision,
        draftUpdatedAt: row.draft_updated_at,
      }
    : null;
}

/** How long a deleted page can be restored. */
export const DELETED_KEPT_DAYS = 30;

/**
 * Moves a page to Recently deleted: off the site (its live version is
 * dropped, its versions kept) and its address free for another page.
 */
export async function deletePage(
  database: Kysely<Database>,
  pageId: string,
): Promise<boolean> {
  const result = await database
    .updateTable("site_pages")
    .set({
      deleted_at: sql`current_timestamp`,
      live_version_id: null,
      live_html: null,
      live_course_ids: [],
      draft_is_live: false,
    })
    .where("id", "=", pageId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

/** Deletes for good the pages deleted more than `DELETED_KEPT_DAYS` ago. */
export async function purgeDeletedPages(
  database: Kysely<Database>,
): Promise<void> {
  await database
    .deleteFrom("site_pages")
    .where(
      "deleted_at",
      "<",
      sql<Date>`current_timestamp - make_interval(days => ${DELETED_KEPT_DAYS})`,
    )
    .execute();
}

export interface DeletedPageRow extends SitePageSummaryRow {
  deletedAt: Date;
}

/** Recently deleted pages, newest first. */
export async function listDeletedPages(
  database: Kysely<Database>,
): Promise<DeletedPageRow[]> {
  const rows = await selectSummaries(database)
    .select("site_pages.deleted_at")
    .where("site_pages.deleted_at", "is not", null)
    .orderBy("site_pages.deleted_at", "desc")
    .execute();
  return rows.map((row) => ({
    ...toSummary(row),
    deletedAt: row.deleted_at!,
  }));
}

/** Brings a deleted page back as a draft at `slug`. */
export async function restoreDeletedPage(
  database: Kysely<Database>,
  pageId: string,
  slug: string,
): Promise<boolean> {
  const result = await database
    .updateTable("site_pages")
    .set({
      deleted_at: null,
      slug,
      updated_at: sql`current_timestamp`,
    })
    .where("id", "=", pageId)
    .where("deleted_at", "is not", null)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

/** A deleted page's address, or null when there is no such deleted page. */
export async function findDeletedSlug(
  database: Kysely<Database>,
  pageId: string,
): Promise<string | null> {
  const row = await database
    .selectFrom("site_pages")
    .select("slug")
    .where("id", "=", pageId)
    .where("deleted_at", "is not", null)
    .executeTakeFirst();
  return row?.slug ?? null;
}

// --- Versions and the live page -------------------------------------------

/** The newest versions, without their documents (the editor lists them). */
export async function listVersions(
  database: Kysely<Database>,
  pageId: string,
): Promise<SitePageVersionRow[]> {
  const rows = await database
    .selectFrom("site_page_versions")
    .select(["id", "number", "published_at"])
    .where("page_id", "=", pageId)
    .orderBy("number", "desc")
    .limit(KEPT_VERSIONS)
    .execute();
  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    publishedAt: row.published_at,
  }));
}

export async function findVersionDocument(
  database: Kysely<Database>,
  pageId: string,
  versionId: string,
): Promise<Record<string, unknown> | null> {
  const row = await database
    .selectFrom("site_page_versions")
    .select("document")
    .where("page_id", "=", pageId)
    .where("id", "=", versionId)
    .executeTakeFirst();
  return row?.document ?? null;
}

/**
 * Locks the page row until the transaction ends, so publishing, rolling
 * back and taking down never interleave on one page.
 */
export async function lockPage(
  database: Kysely<Database>,
  pageId: string,
): Promise<{
  draft: Record<string, unknown>;
  draftRevision: number;
  liveVersionId: string | null;
} | null> {
  const row = await database
    .selectFrom("site_pages")
    .select(["draft", "draft_revision", "live_version_id"])
    .where("id", "=", pageId)
    .where("deleted_at", "is", null)
    .forUpdate()
    .executeTakeFirst();
  return row
    ? {
        draft: row.draft,
        draftRevision: row.draft_revision,
        liveVersionId: row.live_version_id,
      }
    : null;
}

export async function insertVersion(
  database: Kysely<Database>,
  input: { pageId: string; document: unknown; publishedBy: string | null },
): Promise<{ id: string; number: number }> {
  return await database
    .insertInto("site_page_versions")
    .values({
      page_id: input.pageId,
      number: sql<number>`coalesce((select max(number) from site_page_versions where page_id = ${input.pageId}), 0) + 1`,
      document: JSON.stringify(input.document),
      published_by: input.publishedBy,
    })
    .returning(["id", "number"])
    .executeTakeFirstOrThrow();
}

/** Deletes versions beyond the newest `KEPT_VERSIONS`, never the live one. */
export async function pruneVersions(
  database: Kysely<Database>,
  pageId: string,
): Promise<void> {
  await sql`
    delete from site_page_versions
    where page_id = ${pageId}
      and id is distinct from (
        select live_version_id from site_pages where id = ${pageId}
      )
      and number <= (
        select max(number) - ${KEPT_VERSIONS} from site_page_versions
        where page_id = ${pageId}
      )
  `.execute(database);
}

export async function setLive(
  database: Kysely<Database>,
  pageId: string,
  input: {
    versionId: string | null;
    html: string | null;
    courseIds: string[];
    draftIsLive: boolean;
  },
): Promise<void> {
  await database
    .updateTable("site_pages")
    .set({
      live_version_id: input.versionId,
      live_html: input.html,
      live_course_ids: input.courseIds,
      draft_is_live: input.draftIsLive,
      updated_at: sql`current_timestamp`,
    })
    .where("id", "=", pageId)
    .execute();
}

/** Keeps freshly rendered HTML for a page whose live version is unchanged. */
export async function updateLiveHtml(
  database: Kysely<Database>,
  pageId: string,
  input: { versionId: string; html: string; courseIds: string[] },
): Promise<void> {
  await database
    .updateTable("site_pages")
    .set({ live_html: input.html, live_course_ids: input.courseIds })
    .where("id", "=", pageId)
    .where("live_version_id", "=", input.versionId)
    .execute();
}

export interface LivePageRow {
  pageId: string;
  versionId: string;
  document: Record<string, unknown>;
  html: string | null;
}

/** A live page with the content of its live version. */
export async function findLiveBySlug(
  database: Kysely<Database>,
  slug: string,
): Promise<LivePageRow | null> {
  const row = await database
    .selectFrom("site_pages")
    .innerJoin(
      "site_page_versions",
      "site_page_versions.id",
      "site_pages.live_version_id",
    )
    .select([
      "site_pages.id as page_id",
      "site_page_versions.id as version_id",
      "site_pages.live_html",
      "site_page_versions.document",
    ])
    .where("site_pages.slug", "=", slug)
    .where("site_pages.deleted_at", "is", null)
    .executeTakeFirst();
  return row
    ? {
        pageId: row.page_id,
        versionId: row.version_id,
        document: row.document,
        html: row.live_html,
      }
    : null;
}
