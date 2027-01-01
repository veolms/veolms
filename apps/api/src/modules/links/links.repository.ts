import type { VisitChannel } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

/** What makes a link a campaign link. */
export interface CampaignColumns {
  name: string | null;
  channel: Exclude<VisitChannel, "direct"> | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  coupon_id: string | null;
  celebration: "poppers" | "ribbons" | "sparkles" | "none" | null;
  offer_title: string | null;
  offer_message: string | null;
}

const campaignColumns = [
  "short_links.name",
  "short_links.channel",
  "short_links.utm_source",
  "short_links.utm_medium",
  "short_links.utm_campaign",
  "short_links.utm_content",
  "short_links.coupon_id",
  "short_links.celebration",
  "short_links.offer_title",
  "short_links.offer_message",
] as const;

export interface ShortLinkRow extends CampaignColumns {
  coupon_code: string | null;
  id: string;
  path: string;
  destination: string;
  mode: "redirect" | "rewrite";
  redirect_status: 301 | 302;
  keep_storage: boolean;
  is_active: boolean;
  visit_count: string;
  last_visited_at: Date | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: Date;
  updated_at: Date;
}

function selectLinks(database: DatabaseExecutor) {
  return database
    .selectFrom("short_links")
    .leftJoin("users", "users.id", "short_links.created_by")
    .leftJoin("coupons", "coupons.id", "short_links.coupon_id")
    .select([
      ...campaignColumns,
      "coupons.code as coupon_code",
      "short_links.id",
      "short_links.path",
      "short_links.destination",
      "short_links.mode",
      "short_links.redirect_status",
      "short_links.keep_storage",
      "short_links.is_active",
      "short_links.visit_count",
      "short_links.last_visited_at",
      "short_links.created_by",
      "users.display_name as created_by_name",
      "short_links.created_at",
      "short_links.updated_at",
    ]);
}

export async function listLinks(
  database: DatabaseExecutor,
): Promise<ShortLinkRow[]> {
  return (await selectLinks(database)
    .orderBy("short_links.created_at", "desc")
    .execute()) as ShortLinkRow[];
}

export async function findLinkById(
  database: DatabaseExecutor,
  id: string,
): Promise<ShortLinkRow | undefined> {
  return (await selectLinks(database)
    .where("short_links.id", "=", id)
    .executeTakeFirst()) as ShortLinkRow | undefined;
}

/** Holds the link's row until the transaction ends. */
export async function lockLink(
  database: DatabaseExecutor,
  id: string,
): Promise<void> {
  await database
    .selectFrom("short_links")
    .select("id")
    .where("id", "=", id)
    .forUpdate()
    .execute();
}

/** The active link at a (normalised) path, for the website Worker. */
export async function findActiveLinkByPath(
  database: DatabaseExecutor,
  path: string,
) {
  const row = await database
    .selectFrom("short_links")
    .select([
      ...campaignColumns,
      "short_links.id",
      "short_links.path",
      "short_links.destination",
      "short_links.mode",
      "short_links.redirect_status",
      "short_links.keep_storage",
    ])
    .where("path", "=", path)
    .where("is_active", "=", true)
    .executeTakeFirst();
  return row as
    | (CampaignColumns &
        Pick<
          ShortLinkRow,
          | "id"
          | "path"
          | "destination"
          | "mode"
          | "redirect_status"
          | "keep_storage"
        >)
    | undefined;
}

/** Which of these paths other links already use (paused ones too). */
export async function findTakenLinkPaths(
  database: DatabaseExecutor,
  paths: readonly string[],
  exceptLinkId?: string,
): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  let query = database
    .selectFrom("short_links")
    .select("path")
    .where("path", "in", paths);
  if (exceptLinkId) query = query.where("id", "!=", exceptLinkId);
  const rows = await query.execute();
  return new Set(rows.map((row) => row.path));
}

/** Which of these names are usernames (compared without case). */
export async function findTakenUsernames(
  database: DatabaseExecutor,
  names: readonly string[],
): Promise<Set<string>> {
  if (names.length === 0) return new Set();
  const rows = await database
    .selectFrom("users")
    .select(sql<string>`lower(username)`.as("name"))
    .where(sql<string>`lower(username)`, "in", names)
    .execute();
  return new Set(rows.map((row) => row.name));
}

export async function insertLink(
  database: DatabaseExecutor,
  link: {
    path: string;
    destination: string;
    mode: "redirect" | "rewrite";
    redirectStatus: 301 | 302;
    keepStorage: boolean;
    createdBy: string | null;
    /** Columns left undefined are not written. */
    campaign: Partial<CampaignColumns>;
  },
): Promise<string> {
  const row = await database
    .insertInto("short_links")
    .values({
      ...link.campaign,
      path: link.path,
      destination: link.destination,
      mode: link.mode,
      redirect_status: link.redirectStatus,
      keep_storage: link.keepStorage,
      created_by: link.createdBy,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updateLink(
  database: DatabaseExecutor,
  id: string,
  changes: {
    path?: string;
    destination?: string;
    mode?: "redirect" | "rewrite";
    redirectStatus?: 301 | 302;
    keepStorage?: boolean;
    isActive?: boolean;
    campaign: Partial<CampaignColumns>;
  },
): Promise<boolean> {
  const result = await database
    .updateTable("short_links")
    .set({
      ...changes.campaign,
      ...(changes.path !== undefined ? { path: changes.path } : {}),
      ...(changes.destination !== undefined
        ? { destination: changes.destination }
        : {}),
      ...(changes.mode !== undefined ? { mode: changes.mode } : {}),
      ...(changes.redirectStatus !== undefined
        ? { redirect_status: changes.redirectStatus }
        : {}),
      ...(changes.keepStorage !== undefined
        ? { keep_storage: changes.keepStorage }
        : {}),
      ...(changes.isActive !== undefined
        ? { is_active: changes.isActive }
        : {}),
      updated_at: sql`current_timestamp`,
    })
    .where("id", "=", id)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

export async function deleteLink(
  database: DatabaseExecutor,
  id: string,
): Promise<string | null> {
  const row = await database
    .deleteFrom("short_links")
    .where("id", "=", id)
    .returning("path")
    .executeTakeFirst();
  return row?.path ?? null;
}

export async function recordVisit(
  database: DatabaseExecutor,
  id: string,
): Promise<void> {
  await database
    .updateTable("short_links")
    .set({
      visit_count: sql`visit_count + 1`,
      last_visited_at: sql`current_timestamp`,
    })
    .where("id", "=", id)
    .where("is_active", "=", true)
    .execute();
}
