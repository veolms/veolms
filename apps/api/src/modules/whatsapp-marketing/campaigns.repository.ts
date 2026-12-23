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

export async function recordTaps(
  database: Executor,
  taps: readonly { recipientId: string; at: Date }[],
): Promise<void> {
  await sql`
    with e as (
      select id, min(at) as at, count(*) as taps
      from unnest(
        ${sql.val(taps.map((tap) => tap.recipientId))}::uuid[],
        ${sql.val(taps.map((tap) => tap.at))}::timestamptz[]
      ) as e(id, at)
      group by id
    ), held as (
      select id from whatsapp_campaign_recipients
      where id in (select id from e) order by id for update
    )
    update whatsapp_campaign_recipients r
    set clicked_at = coalesce(r.clicked_at, e.at),
      click_count = r.click_count + e.taps
    from e join held on held.id = e.id
    where r.id = e.id
  `.execute(database);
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

/** What a send needs to know about people, as it is now. */
export async function findPeople(
  database: Executor,
  userIds: readonly string[],
) {
  if (!userIds.length) return [];
  return await database
    .selectFrom("users as u")
    .leftJoin("whatsapp_contacts as c", "c.phone_no", "u.phone_no")
    .select([
      "u.id",
      "u.display_name",
      "u.phone_no",
      "u.phone_verified_at",
      "u.is_deleted",
      "c.marketing_opted_in_at",
      "c.marketing_opted_out_at",
    ])
    .where("u.id", "in", [...userIds])
    .execute();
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
 * Takes the next due people of sending campaigns and marks them "sending"
 * before anything is sent.
 */
export async function claimRecipients(
  database: Executor,
  now: Date,
  leaseUntil: Date,
  limit: number,
): Promise<RecipientRow[]> {
  // Materialized: as a plain subquery it may run again for each row, and
  // every run would take `limit` more people.
  const result = await sql<RecipientRow>`
    with next as materialized (
      select r.id from whatsapp_campaign_recipients r
      join whatsapp_campaigns c on c.id = r.campaign_id
      join whatsapp_templates t on t.id = c.template_id
      where r.status = 'pending' and r.due_at <= ${now}
        and c.status = 'sending' and c.deleted_at is null
        and t.status <> 'pending'
      order by r.due_at, r.id
      limit ${limit}
      for update of r skip locked
    )
    update whatsapp_campaign_recipients r
    set status = 'sending', locked_until = ${leaseUntil},
      attempt_count = r.attempt_count + 1
    from next
    where r.id = next.id
    returning r.*
  `.execute(database);
  return result.rows;
}

/** What became of a claimed person. */
export interface RecipientOutcome {
  id: string;
  status: Extract<
    WhatsAppRecipientRowStatus,
    "pending" | "sent" | "failed" | "skipped"
  >;
  attempts: number;
  waMessageId?: string | undefined;
  /** When to try again; for "pending". */
  dueAt?: Date | undefined;
  errorCode?: string | undefined;
  error?: string | undefined;
  /** It may have gone out, so it still counts against today's limit. */
  unclear?: boolean | undefined;
}

/**
 * Saves a group's outcomes. Meta may have reported on a message before this:
 * what it said stays. Returns each person's status now.
 */
export async function saveOutcomes(
  database: Executor,
  outcomes: readonly RecipientOutcome[],
): Promise<Map<string, WhatsAppRecipientRowStatus>> {
  if (!outcomes.length) return new Map();
  const now = new Date();
  const result = await sql<{
    id: string;
    status: WhatsAppRecipientRowStatus;
  }>`
    with e as (
      select * from unnest(
        ${sql.val(outcomes.map((row) => row.id))}::uuid[],
        ${sql.val(outcomes.map((row) => row.status))}::text[],
        ${sql.val(outcomes.map((row) => row.attempts))}::int[],
        ${sql.val(outcomes.map((row) => row.waMessageId ?? null))}::text[],
        ${sql.val(outcomes.map((row) => row.dueAt ?? null))}::timestamptz[],
        ${sql.val(outcomes.map((row) => row.errorCode ?? null))}::text[],
        ${sql.val(outcomes.map((row) => row.error?.slice(0, 500) ?? null))}::text[],
        ${sql.val(outcomes.map((row) => row.unclear ?? false))}::boolean[]
      ) as e(id, status, attempts, wa_message_id, due_at, error_code, error,
        unclear)
    ), held as (
      select id from whatsapp_campaign_recipients
      where id in (select id from e) order by id for update
    )
    update whatsapp_campaign_recipients r
    set status = case when r.status = 'sending' then e.status else r.status end,
      wa_message_id = coalesce(r.wa_message_id, e.wa_message_id),
      sent_at = case when e.status = 'sent' then coalesce(r.sent_at, ${now})
        else r.sent_at end,
      attempt_count = e.attempts,
      due_at = coalesce(e.due_at, r.due_at),
      locked_until = case when e.unclear then r.locked_until end,
      error_code = case when r.status = 'sending' then e.error_code
        else r.error_code end,
      last_error = case when r.status = 'sending' then e.error
        else r.last_error end
    from e join held on held.id = e.id
    where r.id = e.id
    returning r.id, r.status
  `.execute(database);
  return new Map(result.rows.map((row) => [row.id, row.status]));
}

export interface RecipientStatusUpdate {
  waMessageId: string;
  /** Our recipient, as sent along with the message. */
  recipientId?: string | undefined;
  status: Extract<
    WhatsAppRecipientRowStatus,
    "sent" | "delivered" | "read" | "failed"
  >;
  at: Date;
  errorCode?: string | undefined;
  errorMessage?: string | undefined;
}

const STATUS_RANK: Record<RecipientStatusUpdate["status"], number> = {
  sent: 2,
  failed: 3,
  delivered: 4,
  read: 5,
};

/** One message's news in one: its furthest status and each step's time. */
function mergeStatuses(updates: readonly RecipientStatusUpdate[]) {
  const merged = new Map<
    string,
    RecipientStatusUpdate & { deliveredAt: Date | null; readAt: Date | null }
  >();
  for (const update of updates) {
    const known = merged.get(update.waMessageId);
    const furthest =
      known && STATUS_RANK[known.status] >= STATUS_RANK[update.status]
        ? known
        : update;
    const arrived = update.status === "delivered" || update.status === "read";
    const before = known?.deliveredAt ?? null;
    merged.set(update.waMessageId, {
      ...furthest,
      recipientId: known?.recipientId ?? update.recipientId,
      deliveredAt:
        arrived && (!before || update.at < before) ? update.at : before,
      readAt: known?.readAt ?? (update.status === "read" ? update.at : null),
    });
  }
  return [...merged.values()];
}

/**
 * Meta's reports on messages; a status only moves forward. A message is known
 * by Meta's id, or by the recipient we sent along when that id was never
 * saved: a report can overtake our own note of the send, and it settles a
 * send whose outcome was unknown.
 */
export async function applyRecipientStatuses(
  database: Executor,
  updates: readonly RecipientStatusUpdate[],
): Promise<void> {
  const rows = mergeStatuses(updates);
  if (!rows.length) return;
  const isId = (value: string | undefined) =>
    value && /^[0-9a-f-]{36}$/iu.test(value) ? value : null;
  await sql`
    with e as (
      select * from unnest(
        ${sql.val(rows.map((row) => row.waMessageId))}::text[],
        ${sql.val(rows.map((row) => isId(row.recipientId)))}::uuid[],
        ${sql.val(rows.map((row) => row.status))}::text[],
        ${sql.val(rows.map((row) => STATUS_RANK[row.status]))}::int[],
        ${sql.val(rows.map((row) => row.at))}::timestamptz[],
        ${sql.val(rows.map((row) => row.deliveredAt))}::timestamptz[],
        ${sql.val(rows.map((row) => row.readAt))}::timestamptz[],
        ${sql.val(rows.map((row) => (row.status === "failed" ? (row.errorCode ?? null) : null)))}::text[],
        ${sql.val(rows.map((row) => (row.status === "failed" ? (row.errorMessage ?? null) : null)))}::text[]
      ) as e(wa_message_id, recipient_id, status, rank, at, delivered_at,
        read_at, error_code, error)
    ), matched as (
      select r.id, e.* from e
      join whatsapp_campaign_recipients r on r.wa_message_id = e.wa_message_id
      union all
      select r.id, e.* from e
      join whatsapp_campaign_recipients r on r.id = e.recipient_id
      where r.wa_message_id is null
    ), held as (
      -- Always in the same order, so two servers never wait for each other.
      select id from whatsapp_campaign_recipients
      where id in (select id from matched) order by id for update
    )
    update whatsapp_campaign_recipients r
    set status = m.status,
      wa_message_id = coalesce(r.wa_message_id, m.wa_message_id),
      sent_at = coalesce(r.sent_at, m.at),
      delivered_at = coalesce(r.delivered_at, m.delivered_at),
      read_at = coalesce(r.read_at, m.read_at),
      error_code = m.error_code,
      last_error = m.error
    from matched m join held on held.id = m.id
    where r.id = m.id and case
        when r.error_code = 'UNKNOWN_OUTCOME' then 1
        when r.status = 'pending' then 0
        when r.status = 'sending' then 1
        when r.status = 'sent' then 2
        when r.status = 'failed' then 3
        when r.status = 'delivered' then 4
        else 5 end < m.rank
  `.execute(database);
}

/**
 * Notes replies or stops, each on the newest campaign message that number got
 * in the 72 hours before it.
 */
export async function markResponses(
  database: Executor,
  column: "replied_at" | "stopped_at",
  responses: readonly { phoneNo: string; at: Date }[],
): Promise<void> {
  if (!responses.length) return;
  await sql`
    with answered as (
      select newest.id, min(e.at) as at
      from unnest(
        ${sql.val(responses.map((response) => response.phoneNo))}::text[],
        ${sql.val(responses.map((response) => response.at))}::timestamptz[]
      ) as e(phone_no, at)
      cross join lateral (
        select r.id from whatsapp_campaign_recipients r
        where r.phone_no = e.phone_no
          and r.sent_at >= e.at - interval '72 hours'
        order by r.sent_at desc
        limit 1
      ) newest
      group by newest.id
    )
    update whatsapp_campaign_recipients r
    set ${sql.ref(column)} = answered.at
    from answered
    where r.id = answered.id and r.${sql.ref(column)} is null
  `.execute(database);
}
