import type {
  DatabaseExecutor,
  OrderSourceTable,
  SiteVisitTable,
} from "@veolms/database";
import { sql, type Insertable } from "kysely";

export type VisitRow = Insertable<SiteVisitTable>;
export type OrderSourceRow = Insertable<OrderSourceTable>;

export function findActiveLink(database: DatabaseExecutor, linkId: string) {
  return database
    .selectFrom("short_links")
    .select([
      "id",
      "destination",
      "channel",
      "coupon_id",
      "celebration",
      "offer_title",
      "offer_message",
    ])
    .where("id", "=", linkId)
    .where("is_active", "=", true)
    .executeTakeFirst();
}
export type ActiveLink = NonNullable<
  Awaited<ReturnType<typeof findActiveLink>>
>;

/** The email a tracked link was in, and whom that copy went to. */
export function findEmailRecipient(
  database: DatabaseExecutor,
  ref: { recipientId: string } | { emailId: string; userId: string },
) {
  const query = database
    .selectFrom("marketing_email_recipients")
    .select(["email_id", "user_id"]);
  return (
    "recipientId" in ref
      ? query.where("id", "=", ref.recipientId)
      : query
          .where("email_id", "=", ref.emailId)
          .where("user_id", "=", ref.userId)
          .where("order_id", "is", null)
  ).executeTakeFirst();
}

/** The campaign a tracked button was in, and whom that copy went to. */
export function findWhatsAppRecipient(
  database: DatabaseExecutor,
  recipientId: string,
) {
  return database
    .selectFrom("whatsapp_campaign_recipients as r")
    .innerJoin("whatsapp_campaigns as c", "c.id", "r.campaign_id")
    .select(["r.campaign_id", "r.user_id", "c.template_id"])
    .where("r.id", "=", recipientId)
    .executeTakeFirst();
}

export async function templateExists(
  database: DatabaseExecutor,
  templateId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("whatsapp_templates")
    .select("id")
    .where("id", "=", templateId)
    .executeTakeFirst();
  return row !== undefined;
}

/** The newest template of this name; a name can have several languages. */
export async function findTemplateIdByName(
  database: DatabaseExecutor,
  name: string,
): Promise<string | null> {
  const row = await database
    .selectFrom("whatsapp_templates")
    .select("id")
    .where("name", "=", name)
    .where("deleted_at", "is", null)
    .orderBy("created_at", "desc")
    .limit(1)
    .executeTakeFirst();
  return row?.id ?? null;
}

/**
 * A visit sent again is not added twice, but goes to the visitor it came
 * with last: another tab may have set the browser's cookie in between, and
 * that is the id the browser keeps.
 */
export async function insertVisits(
  database: DatabaseExecutor,
  visits: readonly VisitRow[],
): Promise<void> {
  // One insert cannot change the same row twice: the last one counts.
  const once = [...new Map(visits.map((visit) => [visit.id, visit])).values()];
  await database
    .insertInto("site_visits")
    .values(once)
    .onConflict((conflict) =>
      conflict.column("id").doUpdateSet((eb) => ({
        visitor_id: eb.ref("excluded.visitor_id"),
        user_id: eb.fn.coalesce("site_visits.user_id", "excluded.user_id"),
      })),
    )
    .execute();
}

/** Gives this browser's recent visits to the person now signed in. */
export async function claimVisits(
  database: DatabaseExecutor,
  visitorId: string,
  userId: string,
  since: Date,
): Promise<void> {
  await database
    .updateTable("site_visits")
    .set({ user_id: userId })
    .where("visitor_id", "=", visitorId)
    .where("user_id", "is", null)
    .where("created_at", ">=", since)
    .execute();
}

/**
 * The newest visit since `since` that did not come directly, of this browser
 * or this person. Asked one at a time, so that each uses its own index.
 */
export async function findSourceVisit(
  database: DatabaseExecutor,
  by: { visitorId: string | null; userId: string },
  since: Date,
) {
  const newest = database
    .selectFrom("site_visits")
    .select([
      "channel",
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_content",
      "short_link_id",
      "whatsapp_template_id",
      "whatsapp_campaign_id",
      "marketing_email_id",
      "created_at",
    ])
    .where("channel", "<>", "direct")
    .where("created_at", ">=", since)
    .orderBy("created_at", "desc")
    .limit(1);
  const ofPerson = await newest
    .where("user_id", "=", by.userId)
    .executeTakeFirst();
  const ofBrowser = by.visitorId
    ? await newest.where("visitor_id", "=", by.visitorId).executeTakeFirst()
    : undefined;
  if (!ofPerson || !ofBrowser) return ofPerson ?? ofBrowser;
  return ofBrowser.created_at > ofPerson.created_at ? ofBrowser : ofPerson;
}

/** Writes an order's source, over the one it had. */
export async function saveOrderSource(
  database: DatabaseExecutor,
  { order_id: orderId, ...source }: OrderSourceRow,
): Promise<void> {
  // The link's label is copied too: the link may be deleted later.
  const row = {
    ...source,
    short_link_label: source.short_link_id
      ? sql<string>`(select coalesce(nullif(name, ''), path) from short_links
          where id = ${source.short_link_id})`
      : null,
  };
  await database
    .insertInto("order_sources")
    .values({ order_id: orderId, ...row })
    .onConflict((conflict) => conflict.column("order_id").doUpdateSet(row))
    .execute();
}

/** Marks an order as direct, unless it already has a source. */
export async function saveDirectOrder(
  database: DatabaseExecutor,
  orderId: string,
): Promise<void> {
  await database
    .insertInto("order_sources")
    .values({ order_id: orderId, channel: "direct" })
    .onConflict((conflict) => conflict.column("order_id").doNothing())
    .execute();
}

/** Visits are kept this long; an order's source stays with the order. */
const VISITS_KEPT = sql<Date>`now() - interval '13 months'`;
export const VISITS_PAST_KEEPING = sql`created_at < ${VISITS_KEPT}`;

/** Deletes one batch of old visits; returns how many went. */
export async function purgeOldVisits(
  database: DatabaseExecutor,
  limit: number,
): Promise<number> {
  const result = await database
    .deleteFrom("site_visits")
    .where("id", "in", (eb) =>
      eb
        .selectFrom("site_visits")
        .select("id")
        .where("created_at", "<", VISITS_KEPT)
        .limit(limit),
    )
    .executeTakeFirst();
  return Number(result.numDeletedRows);
}
