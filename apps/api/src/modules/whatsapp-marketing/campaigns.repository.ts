import type {
  MarketingOverview,
  MarketingSales,
  WhatsAppAudience,
  WhatsAppCampaignCounts,
  WhatsAppCampaignListQuery,
  WhatsAppRecipientFilter,
  WhatsAppRecipientListQuery,
} from "@veolms/contracts";
import type {
  Database,
  DatabaseExecutor as Executor,
  WhatsAppCampaignRecipientTable,
  WhatsAppCampaignRowStatus,
  WhatsAppCampaignTable,
  WhatsAppRecipientRowStatus,
} from "@veolms/database";
import {
  sql,
  type Insertable,
  type Kysely,
  type RawBuilder,
  type Selectable,
  type SqlBool,
  type Updateable,
} from "kysely";

import { exactCursorTimestamp } from "../../lib/keyset.ts";
import { containsPattern } from "../../lib/like-pattern.ts";
import { countLeads } from "../marketing/marketing-leads.ts";
import { salesAfter } from "../marketing/marketing-sales.ts";
import { messagedPhonesSince } from "../whatsapp/index.ts";
import {
  audienceQuery,
  WHATSAPP_LEADS,
  type LeftOutReason,
} from "./whatsapp-audience.ts";

export type CampaignRow = Selectable<WhatsAppCampaignTable> & {
  template_name: string;
  template_language: string;
};
export type RecipientRow = Selectable<WhatsAppCampaignRecipientTable>;

const campaigns = (database: Executor) =>
  database
    .selectFrom("whatsapp_campaigns as c")
    .innerJoin("whatsapp_templates as t", "t.id", "c.template_id")
    .selectAll("c")
    .select(["t.name as template_name", "t.language as template_language"])
    .where("c.deleted_at", "is", null);

export function findCampaign(database: Executor, id: string) {
  return campaigns(database).where("c.id", "=", id).executeTakeFirst();
}

export function listCampaigns(
  database: Executor,
  query: WhatsAppCampaignListQuery,
  after: { at: Date; id: string } | null,
) {
  let statement = campaigns(database)
    .orderBy("c.created_at", "desc")
    .orderBy("c.id", "desc")
    .limit(query.limit + 1);
  if (query.search) {
    statement = statement.where(
      "c.name",
      "ilike",
      containsPattern(query.search),
    );
  }
  if (query.status) statement = statement.where("c.status", "=", query.status);
  if (after) {
    const at = exactCursorTimestamp(
      ["whatsapp_campaigns"],
      "created_at",
      after.id,
      after.at,
    );
    statement = statement.where((eb) =>
      eb.or([
        eb("c.created_at", "<", at),
        eb.and([eb("c.created_at", "=", at), eb("c.id", "<", after.id)]),
      ]),
    );
  }
  return statement.execute();
}

export async function insertCampaign(
  database: Executor,
  values: Insertable<WhatsAppCampaignTable>,
): Promise<string> {
  const row = await database
    .insertInto("whatsapp_campaigns")
    .values(values)
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

/**
 * Changes a campaign only while it is in one of `from`; false when it has
 * moved on.
 */
export async function changeCampaign(
  database: Executor,
  id: string,
  from: readonly WhatsAppCampaignRowStatus[],
  values: Updateable<WhatsAppCampaignTable>,
): Promise<boolean> {
  const row = await database
    .updateTable("whatsapp_campaigns")
    .set({ updated_at: new Date(), ...values })
    .where("id", "=", id)
    .where("status", "in", [...from])
    .where("deleted_at", "is", null)
    .returning("id")
    .executeTakeFirst();
  return Boolean(row);
}

export async function countCampaignsInUse(
  database: Executor,
  templateIds: readonly string[],
): Promise<number> {
  const row = await database
    .selectFrom("whatsapp_campaigns")
    .select((eb) => eb.fn.countAll().as("count"))
    .where("template_id", "in", [...templateIds])
    .where("status", "in", ["scheduled", "sending", "paused"])
    .where("deleted_at", "is", null)
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

export async function pauseCampaigns(
  database: Executor,
  templateId: string,
  reason: string,
): Promise<void> {
  await database
    .updateTable("whatsapp_campaigns")
    .set({ status: "paused", pause_reason: reason, updated_at: new Date() })
    .where("template_id", "=", templateId)
    .where("status", "in", ["scheduled", "sending"])
    .where("deleted_at", "is", null)
    .execute();
}

export function listDueCampaigns(database: Executor, now: Date) {
  return (
    campaigns(database)
      .where("c.status", "=", "scheduled")
      .where("c.scheduled_at", "<=", now)
      // Waits while Meta reviews a change to its template.
      .where("t.status", "<>", "pending")
      .orderBy("c.scheduled_at")
      .execute()
  );
}

/** Marks sending campaigns with nobody left as sent. */
export async function finishCampaigns(database: Executor): Promise<void> {
  await database
    .updateTable("whatsapp_campaigns as c")
    .set({ status: "sent", finished_at: new Date(), updated_at: new Date() })
    .where("c.status", "=", "sending")
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom("whatsapp_campaign_recipients as r")
            .select("r.id")
            .whereRef("r.campaign_id", "=", "c.id")
            .where("r.status", "in", ["pending", "sending"]),
        ),
      ),
    )
    .execute();
}

export async function countAudience(
  database: Executor,
  audience: WhatsAppAudience,
): Promise<Map<LeftOutReason | null, number>> {
  const result = await sql<{ left_out: LeftOutReason | null; count: string }>`
    select left_out, count(*) as count
    from (${audienceQuery(audience)}) audience
    group by left_out
  `.execute(database);
  return new Map(result.rows.map((row) => [row.left_out, Number(row.count)]));
}

/** Everyone who can get it, once per number; returns how many. */
export async function insertRecipients(
  database: Executor,
  campaignId: string,
  audience: WhatsAppAudience,
): Promise<number> {
  const result = await sql`
    insert into whatsapp_campaign_recipients (campaign_id, user_id, phone_no)
    select distinct on (audience.phone_no)
      ${campaignId}::uuid, audience.user_id, audience.phone_no
    from (${audienceQuery(audience)}) audience
    where audience.left_out is null
    order by audience.phone_no, audience.user_id
    on conflict do nothing
  `.execute(database);
  return Number(result.numAffectedRows ?? 0);
}

/** Who is left is not sent to. */
export async function skipPending(
  database: Executor,
  campaignId: string,
  reason: { code: string; message: string },
): Promise<void> {
  await database
    .updateTable("whatsapp_campaign_recipients")
    .set({
      status: "skipped",
      error_code: reason.code,
      last_error: reason.message,
    })
    .where("campaign_id", "=", campaignId)
    .where("status", "=", "pending")
    .execute();
}

export async function countRecipients(
  database: Executor,
  campaignIds: readonly string[],
): Promise<Map<string, WhatsAppCampaignCounts>> {
  if (campaignIds.length === 0) return new Map();
  const result = await sql<Record<string, string> & { campaign_id: string }>`
    select campaign_id,
      count(*) as total,
      count(*) filter (where status in ('pending', 'sending')) as pending,
      count(*) filter (where status in ('sent', 'delivered', 'read')) as sent,
      count(*) filter (where status in ('delivered', 'read') or clicked_at is not null) as delivered,
      count(*) filter (where status = 'read' or clicked_at is not null) as read,
      count(clicked_at) as clicked,
      count(*) filter (where replied_at is not null) as replied,
      count(*) filter (where status = 'failed') as failed,
      count(*) filter (where status = 'skipped') as skipped,
      count(*) filter (where stopped_at is not null) as stopped
    from whatsapp_campaign_recipients
    where campaign_id = any(${sql.val(campaignIds)}::uuid[])
    group by campaign_id
  `.execute(database);
  return new Map(
    result.rows.map(({ campaign_id, ...counts }) => [
      campaign_id,
      Object.fromEntries(
        Object.entries(counts).map(([key, value]) => [key, Number(value)]),
      ) as WhatsAppCampaignCounts,
    ]),
  );
}

/** Paid orders within 7 days after a tap on one of the message's links. */
export async function salesFor(
  database: Executor,
  campaignId: string,
): Promise<MarketingSales> {
  return await salesAfter(
    database,
    sql`
      select user_id, clicked_at from whatsapp_campaign_recipients
      where campaign_id = ${campaignId} and clicked_at is not null
    `,
  );
}

/** What was sent in the last `days` days, and what came of it. */
export async function overview(
  database: Executor,
  days: number,
): Promise<MarketingOverview> {
  const since = sql`now() - make_interval(days => ${days})`;
  const [counts, leads, sales] = await Promise.all([
    sql<
      Record<
        | "sent"
        | "delivered"
        | "opened"
        | "clicked"
        | "replied"
        | "stopped"
        | "failed",
        string
      >
    >`
      select count(*) filter (where status in ('sent', 'delivered', 'read')) as sent,
        count(*) filter (where status in ('delivered', 'read') or clicked_at is not null) as delivered,
        count(*) filter (where status = 'read' or clicked_at is not null) as opened,
        count(clicked_at) as clicked,
        count(replied_at) as replied,
        count(stopped_at) as stopped,
        (select count(*) from whatsapp_campaign_recipients f
          where f.status = 'failed' and f.due_at >= ${since}) as failed
      from whatsapp_campaign_recipients
      where sent_at >= ${since}
    `.execute(database),
    countLeads(database, WHATSAPP_LEADS, days),
    salesAfter(
      database,
      sql`
        select user_id, clicked_at from whatsapp_campaign_recipients
        where clicked_at >= ${since}
      `,
    ),
  ]);
  const row = counts.rows[0]!;
  return {
    sent: Number(row.sent),
    delivered: Number(row.delivered),
    opened: Number(row.opened),
    clicked: Number(row.clicked),
    replied: Number(row.replied),
    stopped: Number(row.stopped),
    failed: Number(row.failed),
    leads,
    sales,
  };
}

/** What a tapped link needs: its campaign's choices and template. */
export function findLinkCampaign(
  database: Executor,
  by: { recipientId: string } | { campaignId: string },
) {
  const query = database
    .selectFrom("whatsapp_campaigns as c")
    .innerJoin("whatsapp_templates as t", "t.id", "c.template_id")
    .select(["c.variables", "t.draft"]);
  return (
    "campaignId" in by
      ? query.where("c.id", "=", by.campaignId)
      : query
          .innerJoin(
            "whatsapp_campaign_recipients as r",
            "r.campaign_id",
            "c.id",
          )
          .where("r.id", "=", by.recipientId)
  ).executeTakeFirst();
}

export async function recordClick(
  database: Executor,
  recipientId: string,
): Promise<void> {
  await database
    .updateTable("whatsapp_campaign_recipients")
    .set((eb) => ({
      clicked_at: sql<Date>`coalesce(clicked_at, current_timestamp)`,
      click_count: eb("click_count", "+", 1),
    }))
    .where("id", "=", recipientId)
    .execute();
}

export async function listProblems(database: Executor, campaignId: string) {
  const rows = await database
    .selectFrom("whatsapp_campaign_recipients")
    .select(["status", "last_error"])
    .select((eb) => eb.fn.countAll().as("count"))
    .where("campaign_id", "=", campaignId)
    .where("status", "in", ["failed", "skipped"])
    .groupBy(["status", "last_error"])
    .orderBy("count", "desc")
    .execute();
  return rows.map((row) => ({
    status: row.status as "failed" | "skipped",
    reason: row.last_error ?? "No reason given",
    count: Number(row.count),
  }));
}

/** Each filter counts who the report's number of that name counts. */
const RECIPIENT_FILTERS: Record<
  Exclude<WhatsAppRecipientFilter, "all">,
  RawBuilder<SqlBool>
> = {
  delivered: sql`(r.status in ('delivered', 'read') or r.clicked_at is not null)`,
  read: sql`(r.status = 'read' or r.clicked_at is not null)`,
  clicked: sql`r.clicked_at is not null`,
  replied: sql`r.replied_at is not null`,
  stopped: sql`r.stopped_at is not null`,
  unsent: sql`r.status in ('failed', 'skipped')`,
  waiting: sql`r.status in ('pending', 'sending')`,
};

export function listRecipients(
  database: Executor,
  campaignId: string,
  query: WhatsAppRecipientListQuery,
  afterId: string | null,
) {
  let statement = database
    .selectFrom("whatsapp_campaign_recipients as r")
    .leftJoin("users as u", "u.id", "r.user_id")
    .selectAll("r")
    .select("u.display_name")
    .where("r.campaign_id", "=", campaignId)
    .orderBy("r.id")
    .limit(query.limit + 1);
  if (query.filter !== "all") {
    statement = statement.where(RECIPIENT_FILTERS[query.filter]);
  }
  if (afterId) statement = statement.where("r.id", ">", afterId);
  return statement.execute();
}

/** What a send needs to know about a person, as it is now. */
export function findPerson(database: Executor, userId: string) {
  return database
    .selectFrom("users as u")
    .leftJoin("whatsapp_contacts as c", "c.phone_no", "u.phone_no")
    .select([
      "u.display_name",
      "u.phone_no",
      "u.phone_verified_at",
      "u.is_deleted",
      "c.marketing_opted_in_at",
      "c.marketing_opted_out_at",
    ])
    .where("u.id", "=", userId)
    .executeTakeFirst();
}

export async function findAcademyName(database: Executor): Promise<string> {
  const row = await database
    .selectFrom("academy")
    .select("name")
    .executeTakeFirst();
  return row?.name ?? "";
}

/** Different numbers we have messaged since `since`, unclear sends too. */
export async function countPeopleMessagedSince(
  database: Kysely<Database>,
  since: Date,
): Promise<number> {
  const result = await sql<{ count: string }>`
    select count(*) as count from (
      ${messagedPhonesSince(since)}
      union
      select phone_no from whatsapp_campaign_recipients
      where locked_until > ${since}
    ) messaged
  `.execute(database);
  return Number(result.rows[0]?.count ?? 0);
}

/**
 * A send that was under way when its server stopped may have gone out, so it
 * is never sent again.
 */
export async function failUnclearSends(
  database: Executor,
  now: Date,
): Promise<number> {
  const result = await database
    .updateTable("whatsapp_campaign_recipients")
    .set({
      status: "failed",
      error_code: "UNKNOWN_OUTCOME",
      last_error: "We can't tell if this went out",
    })
    .where("status", "=", "sending")
    .where("locked_until", "<", now)
    .executeTakeFirst();
  return Number(result.numUpdatedRows);
}

/**
 * Takes the next due person of a sending campaign and marks them "sending"
 * before anything is sent.
 */
export async function claimRecipient(
  database: Executor,
  now: Date,
  leaseUntil: Date,
): Promise<RecipientRow | undefined> {
  const result = await sql<RecipientRow>`
    update whatsapp_campaign_recipients
    set status = 'sending', locked_until = ${leaseUntil},
      attempt_count = attempt_count + 1
    where id = (
      select r.id from whatsapp_campaign_recipients r
      join whatsapp_campaigns c on c.id = r.campaign_id
      join whatsapp_templates t on t.id = c.template_id
      where r.status = 'pending' and r.due_at <= ${now}
        and c.status = 'sending' and c.deleted_at is null
        and t.status <> 'pending'
      order by r.due_at, r.id
      limit 1
      for update of r skip locked
    ) and status = 'pending'
    returning *
  `.execute(database);
  return result.rows[0];
}

export async function updateRecipient(
  database: Executor,
  id: string,
  values: Updateable<WhatsAppCampaignRecipientTable>,
): Promise<void> {
  await database
    .updateTable("whatsapp_campaign_recipients")
    .set(values)
    .where("id", "=", id)
    .execute();
}

const STATUS_RANK: Record<string, number> = {
  sent: 2,
  failed: 3,
  delivered: 4,
  read: 5,
};

/** Meta's report on a message; a status only moves forward. */
export async function applyRecipientStatus(
  database: Executor,
  update: {
    waMessageId: string;
    status: Extract<
      WhatsAppRecipientRowStatus,
      "sent" | "delivered" | "read" | "failed"
    >;
    at: Date;
    errorCode?: string | undefined;
    errorMessage?: string | undefined;
  },
): Promise<void> {
  const delivered = update.status === "delivered" || update.status === "read";
  await database
    .updateTable("whatsapp_campaign_recipients")
    .set({
      status: update.status,
      ...(delivered
        ? {
            delivered_at: sql<Date>`coalesce(delivered_at, ${update.at})`,
          }
        : {}),
      ...(update.status === "read" ? { read_at: update.at } : {}),
      ...(update.status === "failed"
        ? { error_code: update.errorCode, last_error: update.errorMessage }
        : {}),
    })
    .where("wa_message_id", "=", update.waMessageId)
    .where(
      sql<number>`case status when 'pending' then 0 when 'sending' then 1
        when 'sent' then 2 when 'failed' then 3 when 'delivered' then 4
        else 5 end`,
      "<",
      STATUS_RANK[update.status]!,
    )
    .execute();
}

/**
 * Notes a reply or a stop on the newest campaign message this number got in
 * the 72 hours before it.
 */
export async function markResponse(
  database: Executor,
  column: "replied_at" | "stopped_at",
  phoneNo: string,
  at: Date,
): Promise<void> {
  const since = new Date(at.getTime() - 72 * 60 * 60 * 1000);
  await sql`
    update whatsapp_campaign_recipients
    set ${sql.ref(column)} = coalesce(${sql.ref(column)}, ${at})
    where id = (
      select id from whatsapp_campaign_recipients
      where phone_no = ${phoneNo} and sent_at >= ${since}
      order by sent_at desc
      limit 1
    )
  `.execute(database);
}
