import type {
  CheckoutReminderSkipReason,
  MarketingAudience,
  MarketingEmailListQuery,
  MarketingEmailStats,
  MarketingOverview,
  MarketingRecipientFilter,
  MarketingSales,
} from "@veolms/contracts";
import type {
  DatabaseExecutor,
  MarketingEmailKind,
  MarketingEmailStatus,
} from "@veolms/database";
import { sql, type SqlBool } from "kysely";

import { config } from "../../config.ts";
import { exactCursorTimestamp } from "../../lib/keyset.ts";
import { containsPattern } from "../../lib/like-pattern.ts";
import {
  audienceQuery,
  countAudience as countPeople,
  EMAIL,
} from "./marketing-audience.ts";
import { personMatches } from "./marketing-channel.ts";
import { countLeads } from "./marketing-leads.ts";
import { clicksQuery, salesAfter } from "./marketing-sales.ts";

export interface MarketingEmailRow {
  id: string;
  kind: MarketingEmailKind;
  automation_key: string | null;
  step: number;
  name: string;
  description: string;
  subject: string;
  preheader: string;
  blocks: unknown[];
  design: Record<string, unknown>;
  audience: Record<string, unknown> | null;
  settings: Record<string, unknown> | null;
  status: MarketingEmailStatus;
  scheduled_at: Date | null;
  started_at: Date | null;
  finished_at: Date | null;
  enabled_at: Date | null;
  resend_of: string | null;
  pause_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

const emailColumns = [
  "id",
  "kind",
  "automation_key",
  "step",
  "name",
  "description",
  "subject",
  "preheader",
  "blocks",
  "design",
  "audience",
  "settings",
  "status",
  "scheduled_at",
  "started_at",
  "finished_at",
  "enabled_at",
  "resend_of",
  "pause_reason",
  "created_at",
  "updated_at",
] as const;

/** Whether the mail provider tells us what arrived. */
export const tracksDelivery = () =>
  Boolean(config.EMAIL_SES_CONFIGURATION_SET && config.EMAIL_SES_TOPIC_ARN);

export const EMPTY_STATS: MarketingEmailStats = {
  recipients: 0,
  pending: 0,
  sent: 0,
  failed: 0,
  skipped: 0,
  delivered: 0,
  opened: 0,
  clicked: 0,
  bounced: 0,
  complained: 0,
  unsubscribed: 0,
};

// --- Emails ---

export async function listAutomationEmails(
  database: DatabaseExecutor,
): Promise<MarketingEmailRow[]> {
  return (await database
    .selectFrom("marketing_emails")
    .select(emailColumns)
    .where("kind", "=", "automation")
    .where("deleted_at", "is", null)
    .execute()) as MarketingEmailRow[];
}

/** Broadcasts, the newest first; one more than asked for shows there are more. */
export async function listBroadcasts(
  database: DatabaseExecutor,
  query: MarketingEmailListQuery,
  after: { at: Date; id: string } | null,
): Promise<MarketingEmailRow[]> {
  let statement = database
    .selectFrom("marketing_emails")
    .select(emailColumns)
    .where("kind", "=", "broadcast")
    .where("deleted_at", "is", null)
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .limit(query.limit + 1);
  if (query.search) {
    const pattern = containsPattern(query.search);
    statement = statement.where((eb) =>
      eb.or([eb("name", "ilike", pattern), eb("subject", "ilike", pattern)]),
    );
  }
  if (query.status) statement = statement.where("status", "=", query.status);
  if (after) {
    const at = exactCursorTimestamp(
      ["marketing_emails"],
      "created_at",
      after.id,
      after.at,
    );
    statement = statement.where((eb) =>
      eb.or([
        eb("created_at", "<", at),
        eb.and([eb("created_at", "=", at), eb("id", "<", after.id)]),
      ]),
    );
  }
  return (await statement.execute()) as MarketingEmailRow[];
}

export async function findEmail(
  database: DatabaseExecutor,
  id: string,
): Promise<MarketingEmailRow | null> {
  return ((await database
    .selectFrom("marketing_emails")
    .select(emailColumns)
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .executeTakeFirst()) ?? null) as MarketingEmailRow | null;
}

export async function findAutomationEmail(
  database: DatabaseExecutor,
  key: string,
  step: 1 | 2 = 1,
): Promise<MarketingEmailRow | null> {
  return ((await database
    .selectFrom("marketing_emails")
    .select(emailColumns)
    .where("automation_key", "=", key)
    .where("step", "=", step)
    .where("deleted_at", "is", null)
    .executeTakeFirst()) ?? null) as MarketingEmailRow | null;
}

export interface NewMarketingEmail {
  kind: MarketingEmailKind;
  automationKey: string | null;
  /** The email of a sequence this is; 1 when not given. */
  step?: 1 | 2;
  name: string;
  description?: string;
  subject: string;
  preheader: string;
  blocks: unknown[];
  design?: Record<string, unknown>;
  audience: MarketingAudience | null;
  settings: Record<string, unknown> | null;
  status: MarketingEmailStatus;
  /** When an automation email was switched on; none when not given. */
  enabledAt?: Date | null;
  resendOf?: string | null;
  createdBy: string | null;
}

export async function insertEmail(
  database: DatabaseExecutor,
  input: NewMarketingEmail,
): Promise<MarketingEmailRow> {
  return (await database
    .insertInto("marketing_emails")
    .values({
      kind: input.kind,
      automation_key: input.automationKey,
      step: input.step ?? 1,
      name: input.name,
      description: input.description ?? "",
      subject: input.subject,
      preheader: input.preheader,
      blocks: JSON.stringify(input.blocks),
      design: JSON.stringify(input.design ?? {}),
      audience: input.audience ? JSON.stringify(input.audience) : null,
      settings: input.settings ? JSON.stringify(input.settings) : null,
      status: input.status,
      enabled_at: input.enabledAt ?? null,
      resend_of: input.resendOf ?? null,
      created_by: input.createdBy,
    })
    .returning(emailColumns)
    .executeTakeFirstOrThrow()) as MarketingEmailRow;
}

/** An automation's email, made the first time it is opened (once). */
export async function insertAutomationEmailOnce(
  database: DatabaseExecutor,
  input: NewMarketingEmail,
): Promise<MarketingEmailRow> {
  const step = input.step ?? 1;
  const existing = await findAutomationEmail(
    database,
    input.automationKey!,
    step,
  );
  if (existing) return existing;
  try {
    return await insertEmail(database, input);
  } catch (error) {
    // Opened twice at once: the other request made it (the unique rule on
    // the key, which a multi-academy install widens per academy).
    if ((error as { code?: unknown } | null)?.code !== "23505") throw error;
    const row = await findAutomationEmail(database, input.automationKey!, step);
    if (!row) throw error;
    return row;
  }
}

export interface MarketingEmailPatch {
  name?: string;
  description?: string;
  subject?: string;
  preheader?: string;
  blocks?: unknown[];
  design?: Record<string, unknown>;
  audience?: MarketingAudience;
  settings?: Record<string, unknown>;
}

/**
 * Saves a patch while the email is in one of `statuses` (a draft, or any
 * automation); null when it is not (already sending, or gone).
 */
export async function updateEmail(
  database: DatabaseExecutor,
  id: string,
  patch: MarketingEmailPatch,
  statuses: readonly MarketingEmailStatus[],
): Promise<MarketingEmailRow | null> {
  return ((await database
    .updateTable("marketing_emails")
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.subject !== undefined ? { subject: patch.subject } : {}),
      ...(patch.preheader !== undefined ? { preheader: patch.preheader } : {}),
      ...(patch.blocks !== undefined
        ? { blocks: JSON.stringify(patch.blocks) }
        : {}),
      ...(patch.design !== undefined
        ? { design: JSON.stringify(patch.design) }
        : {}),
      ...(patch.audience !== undefined
        ? { audience: JSON.stringify(patch.audience) }
        : {}),
      ...(patch.settings !== undefined
        ? { settings: JSON.stringify(patch.settings) }
        : {}),
      updated_at: new Date(),
    })
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .where("status", "in", [...statuses])
    .returning(emailColumns)
    .executeTakeFirst()) ?? null) as MarketingEmailRow | null;
}

/** Moves an email from one of `from` to `to`; null when it was not in `from`. */
export async function setStatus(
  database: DatabaseExecutor,
  id: string,
  from: readonly MarketingEmailStatus[],
  to: MarketingEmailStatus,
  extra: {
    scheduled_at?: Date | null;
    enabled_at?: Date | null;
    pause_reason?: string | null;
  } = {},
): Promise<MarketingEmailRow | null> {
  return ((await database
    .updateTable("marketing_emails")
    .set({ status: to, ...extra, updated_at: new Date() })
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .where("status", "in", [...from])
    .returning(emailColumns)
    .executeTakeFirst()) ?? null) as MarketingEmailRow | null;
}

export async function softDeleteEmail(
  database: DatabaseExecutor,
  id: string,
): Promise<boolean> {
  const result = await database
    .updateTable("marketing_emails")
    .set({ deleted_at: new Date(), updated_at: new Date() })
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .where("kind", "=", "broadcast")
    .where("status", "in", ["draft", "scheduled", "sent", "cancelled"])
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}

// --- Numbers ---

/** It arrived: the provider said so, or it was opened. */
const deliveredRow = sql<SqlBool>`(delivered_at is not null or opened_at is not null
  or clicked_at is not null or complained_at is not null)`;
/** It never arrived: turned away, and not accepted on a later try. */
const bouncedRow = sql<SqlBool>`(bounced_at is not null and not ${deliveredRow})`;

export async function statsFor(
  database: DatabaseExecutor,
  emailIds: readonly string[],
): Promise<Map<string, MarketingEmailStats>> {
  const stats = new Map<string, MarketingEmailStats>();
  if (emailIds.length === 0) return stats;
  const rows = await sql<{
    email_id: string;
    recipients: string;
    pending: string;
    sent: string;
    failed: string;
    skipped: string;
    delivered: string;
    opened: string;
    clicked: string;
    bounced: string;
    complained: string;
    unsubscribed: string;
  }>`
    select email_id,
      count(*) as recipients,
      count(*) filter (where status = 'pending') as pending,
      count(*) filter (where status = 'sent') as sent,
      count(*) filter (where status = 'failed') as failed,
      count(*) filter (where status = 'skipped') as skipped,
      count(*) filter (where ${deliveredRow}) as delivered,
      count(*) filter (where opened_at is not null or clicked_at is not null) as opened,
      count(clicked_at) as clicked,
      count(*) filter (where ${bouncedRow}) as bounced,
      count(complained_at) as complained,
      count(unsubscribed_at) as unsubscribed
    from marketing_email_recipients
    where email_id = any(${sql.val(emailIds)}::uuid[])
    group by email_id
  `.execute(database);
  for (const row of rows.rows) {
    stats.set(row.email_id, {
      recipients: Number(row.recipients),
      pending: Number(row.pending),
      sent: Number(row.sent),
      failed: Number(row.failed),
      skipped: Number(row.skipped),
      delivered: Number(row.delivered),
      opened: Number(row.opened),
      clicked: Number(row.clicked),
      bounced: Number(row.bounced),
      complained: Number(row.complained),
      unsubscribed: Number(row.unsubscribed),
    });
  }
  return stats;
}

export async function countAudience(
  database: DatabaseExecutor,
  audience: MarketingAudience,
): Promise<number> {
  return (await countPeople(database, EMAIL, audience)).get(null) ?? 0;
}

/** Paid orders within 7 days after a recipient clicked the email. */
export async function revenueFor(
  database: DatabaseExecutor,
  emailId: string,
): Promise<MarketingSales> {
  return await salesAfter(
    database,
    clicksQuery(EMAIL, sql`r.email_id = ${emailId}`),
  );
}

/** What was emailed in the last `days` days, and what came of it. */
export async function overview(
  database: DatabaseExecutor,
  days: number,
): Promise<MarketingOverview> {
  const since = sql`now() - make_interval(days => ${days})`;
  const [counts, leads, sales] = await Promise.all([
    sql<
      Record<
        "sent" | "delivered" | "opened" | "clicked" | "stopped" | "failed",
        string
      >
    >`
      select count(*) filter (where status = 'sent') as sent,
        count(*) filter (where ${deliveredRow}) as delivered,
        count(*) filter (where opened_at is not null or clicked_at is not null) as opened,
        count(clicked_at) as clicked,
        count(unsubscribed_at) as stopped,
        (select count(*) from marketing_email_recipients f
          where f.status = 'failed' and f.due_at >= ${since}) as failed
      from marketing_email_recipients
      where sent_at >= ${since}
    `.execute(database),
    countLeads(database, EMAIL, days),
    salesAfter(database, clicksQuery(EMAIL, sql`r.clicked_at >= ${since}`)),
  ]);
  const row = counts.rows[0]!;
  return {
    sent: Number(row.sent),
    delivered: tracksDelivery() ? Number(row.delivered) : null,
    opened: Number(row.opened),
    clicked: Number(row.clicked),
    replied: null,
    stopped: Number(row.stopped),
    failed: Number(row.failed),
    leads,
    sales,
  };
}

/** How many people this email skipped, by the reason it gave. */
export async function skipReasonsFor(
  database: DatabaseExecutor,
  emailId: string,
): Promise<Record<string, number>> {
  const result = await sql<{ reason: string; total: string }>`
    select skip_reason as reason, count(*) as total
    from marketing_email_recipients
    where email_id = ${emailId} and status = 'skipped' and skip_reason is not null
    group by skip_reason
  `.execute(database);
  return Object.fromEntries(
    result.rows.map((row) => [row.reason, Number(row.total)]),
  );
}

/** One-time coupons this email made, and how many were used; null with none. */
export async function reminderCouponsFor(
  database: DatabaseExecutor,
  emailId: string,
): Promise<{ issued: number; redeemed: number } | null> {
  const result = await sql<{ issued: string; redeemed: string }>`
    select count(*) as issued,
      count(*) filter (where exists (
        select 1 from coupon_redemptions cr where cr.coupon_id = r.coupon_id
      )) as redeemed
    from marketing_email_recipients r
    where r.email_id = ${emailId} and r.coupon_id is not null
  `.execute(database);
  const issued = Number(result.rows[0]?.issued ?? 0);
  return issued === 0
    ? null
    : { issued, redeemed: Number(result.rows[0]?.redeemed ?? 0) };
}

/**
 * Orders bought within 7 days of a checkout reminder going out: the order
 * itself, or a newer order of the same person for the same course. The last
 * reminder sent before the payment takes the credit, and each order's total
 * counts once.
 */
export async function checkoutRecoveryFor(
  database: DatabaseExecutor,
  emailId: string,
): Promise<{ amount: number; currency: string | null; orders: number }> {
  const result = await sql<{
    amount: string | null;
    orders: string;
    currency: string | null;
    currencies: string;
  }>`
    with credited as (
      select distinct o.id, o.total_amount, o.currency
      from marketing_email_recipients r
      join orders own on own.id = r.order_id
      join orders o on o.status in ('paid', 'partially_refunded')
        and o.paid_at >= r.sent_at
        and o.paid_at < r.sent_at + interval '7 days'
        and (
          o.id = r.order_id
          or (
            o.user_id = r.user_id
            and o.created_at > own.created_at
            and exists (
              select 1 from order_items oi
              where oi.order_id = o.id and oi.course_id = r.course_id
            )
          )
        )
      where r.email_id = ${emailId}
        and r.status = 'sent'
        and r.sent_at is not null
        and not exists (
          select 1 from marketing_email_recipients later
          where later.order_id = r.order_id
            and later.step > r.step
            and later.status = 'sent'
            and later.sent_at <= o.paid_at
        )
    )
    select coalesce(sum(total_amount), 0) as amount,
      count(*) as orders,
      min(currency) as currency,
      count(distinct currency) as currencies
    from credited
  `.execute(database);
  const row = result.rows[0];
  return {
    amount: Number(row?.amount ?? 0),
    currency: Number(row?.currencies ?? 0) > 1 ? null : (row?.currency ?? null),
    orders: Number(row?.orders ?? 0),
  };
}

export async function listRecipients(
  database: DatabaseExecutor,
  emailId: string,
  filter: MarketingRecipientFilter,
  search: string | undefined,
  page: number,
  pageSize: number,
) {
  let query = database
    .selectFrom("marketing_email_recipients as r")
    .leftJoin("users as u", "u.id", "r.user_id")
    .where("r.email_id", "=", emailId);
  if (search) {
    query = query.where((eb) =>
      eb.or([
        personMatches(search, {
          name: "u.display_name",
          username: "u.username",
          contact: "r.email",
        }),
        eb("r.person_name", "ilike", containsPattern(search)),
      ]),
    );
  }
  switch (filter) {
    case "delivered":
      query = query.where(deliveredRow);
      break;
    case "bounced":
      query = query.where(bouncedRow);
      break;
    case "complained":
      query = query.where("r.complained_at", "is not", null);
      break;
    case "opened":
      query = query.where((eb) =>
        eb.or([
          eb("r.opened_at", "is not", null),
          eb("r.clicked_at", "is not", null),
        ]),
      );
      break;
    case "clicked":
      query = query.where("r.clicked_at", "is not", null);
      break;
    case "not_opened":
      query = query
        .where("r.status", "=", "sent")
        .where("r.opened_at", "is", null)
        .where("r.clicked_at", "is", null);
      break;
    case "unsubscribed":
      query = query.where("r.unsubscribed_at", "is not", null);
      break;
    case "failed":
      query = query.where("r.status", "=", "failed");
      break;
    case "skipped":
      query = query.where("r.status", "=", "skipped");
      break;
    case "all":
      break;
  }
  const [rows, total] = await Promise.all([
    query
      .select([
        "r.id",
        "r.user_id",
        (eb) =>
          eb.fn
            .coalesce("u.display_name", "r.person_name", sql<string>`''`)
            .as("name"),
        "r.email",
        "r.status",
        "r.sent_at",
        "r.delivered_at",
        "r.bounced_at",
        "r.complained_at",
        "r.opened_at",
        "r.clicked_at",
        "r.unsubscribed_at",
        "r.last_error",
      ])
      .orderBy("r.sent_at", (ob) => ob.desc().nullsLast())
      .orderBy("r.id")
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .execute(),
    query
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .executeTakeFirst(),
  ]);
  return { rows, total: Number(total?.count ?? 0) };
}

// --- The send queue ---

/** Copies a broadcast's audience into its queue, once per person. */
export async function queueAudience(
  database: DatabaseExecutor,
  emailId: string,
  audience: MarketingAudience,
): Promise<number> {
  const result = await sql`
    insert into marketing_email_recipients
      (email_id, user_id, person_id, person_name, email)
    select ${emailId}::uuid, people.user_id, people.person_id,
      case when people.person_id is not null then people.name end, people.contact
    from (${audienceQuery(EMAIL, audience)}) people
    where people.left_out is null
    on conflict do nothing
  `.execute(database);
  return Number(result.numAffectedRows ?? 0);
}

/**
 * Starts a broadcast: its audience copied into the queue and the email
 * marked sending, in one transaction (the caller's). Null when it was not
 * a draft or scheduled any more.
 */
export async function startBroadcast(
  trx: DatabaseExecutor,
  id: string,
  audience: MarketingAudience,
  now: Date,
): Promise<MarketingEmailRow | null> {
  const started = ((await trx
    .updateTable("marketing_emails")
    .set({
      status: "sending",
      started_at: now,
      scheduled_at: now,
      updated_at: now,
    })
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .where("status", "in", ["draft", "scheduled"])
    .returning(emailColumns)
    .executeTakeFirst()) ?? null) as MarketingEmailRow | null;
  if (started) await queueAudience(trx, id, audience);
  return started;
}

/** Sending broadcasts with nothing left to send become sent. */
export async function finishBroadcasts(database: DatabaseExecutor, now: Date) {
  await sql`
    update marketing_emails m
    set status = 'sent', finished_at = ${now}, updated_at = ${now}
    where m.kind = 'broadcast' and m.status = 'sending'
      and not exists (
        select 1 from marketing_email_recipients r
        where r.email_id = m.id and r.status = 'pending'
      )
  `.execute(database);
}

export async function listActiveAutomations(
  database: DatabaseExecutor,
): Promise<MarketingEmailRow[]> {
  return (await database
    .selectFrom("marketing_emails")
    .select(emailColumns)
    .where("kind", "=", "automation")
    .where("status", "=", "active")
    .where("deleted_at", "is", null)
    .execute()) as MarketingEmailRow[];
}

export interface ClaimedRecipient {
  id: string;
  email_id: string;
  /** Null for someone from a list. */
  user_id: string | null;
  person_id: string | null;
  person_name: string | null;
  email: string;
  course_id: string | null;
  order_id: string | null;
  step: number;
  created_at: Date;
  coupon_id: string | null;
  attempt_count: number;
  locked_until: Date;
}

/**
 * The next due copies, leased to this sender. Copies of an email that was
 * cancelled, paused or deleted stay where they are.
 */
export async function claimDueRecipients(
  database: DatabaseExecutor,
  {
    limit,
    now,
    leaseUntil,
    maxAttempts,
  }: {
    limit: number;
    now: Date;
    leaseUntil: Date;
    maxAttempts: number;
  },
): Promise<ClaimedRecipient[]> {
  if (limit <= 0) return [];
  // Materialized: as a plain subquery it may run again for each row, and
  // every run would take `limit` more people.
  const result = await sql<ClaimedRecipient>`
    with due as materialized (
      select q.id
      from marketing_email_recipients q
      join marketing_emails m on m.id = q.email_id
      where q.status = 'pending'
        and q.due_at <= ${now}
        and (q.locked_until is null or q.locked_until < ${now})
        and q.attempt_count < ${maxAttempts}
        and m.deleted_at is null
        and m.status in ('sending', 'active')
      order by q.due_at
      limit ${limit}
      for update of q skip locked
    )
    update marketing_email_recipients r
    set locked_until = ${leaseUntil}, attempt_count = r.attempt_count + 1
    from due
    where r.id = due.id
    returning r.id, r.email_id, r.user_id, r.person_id, r.person_name,
      r.email, r.course_id, r.order_id,
      r.step, r.created_at, r.coupon_id, r.attempt_count, r.locked_until
  `.execute(database);
  return result.rows;
}

/** The claim a sender holds on a row: its id and the lease it was given. */
export type RecipientLease = { id: string; lease: Date };

/**
 * Whether the caller still holds the row's lease: still pending, still
 * locked until the time it claimed it with. Checked just before a checkout
 * reminder goes to the provider, so a row taken over (or settled by a
 * payment) meanwhile is not sent twice or after the order was paid.
 */
export async function holdsLease(
  database: DatabaseExecutor,
  key: RecipientLease,
): Promise<boolean> {
  const row = await database
    .selectFrom("marketing_email_recipients")
    .select("id")
    .where("id", "=", key.id)
    .where("locked_until", "=", key.lease)
    .where("status", "=", "pending")
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * Notes a group of copies as sent. Like `markRecipient`, only for rows whose
 * lease the caller still holds; returns the others.
 */
export async function markSent(
  database: DatabaseExecutor,
  sent: readonly (RecipientLease & { at: Date })[],
): Promise<string[]> {
  if (!sent.length) return [];
  const marked = await sql<{ id: string }>`
    update marketing_email_recipients r
    set status = 'sent', sent_at = coalesce(r.sent_at, e.at),
      locked_until = null, last_error = null
    from unnest(
      ${sql.val(sent.map((row) => row.id))}::uuid[],
      ${sql.val(sent.map((row) => row.lease))}::timestamptz[],
      ${sql.val(sent.map((row) => row.at))}::timestamptz[]
    ) as e(id, lease, at)
    where r.id = e.id and (
      (r.status = 'pending' and r.locked_until = e.lease)
      -- Its delivery was reported before this.
      or r.status = 'sent'
    )
    returning r.id
  `.execute(database);
  const ids = new Set(marked.rows.map((row) => row.id));
  return sent.map((row) => row.id).filter((id) => !ids.has(id));
}

/**
 * Records what became of a claimed copy. It only touches the row while the
 * caller still holds the lease; false means the row was taken over (or is no
 * longer pending) and nothing changed.
 */
export async function markRecipient(
  database: DatabaseExecutor,
  key: RecipientLease,
  change:
    | { status: "sent"; at: Date }
    | {
        status: "skipped";
        error: string;
        skipReason?: CheckoutReminderSkipReason;
      }
    | { status: "failed"; error: string }
    | {
        status: "pending";
        retryAt: Date;
        error: string;
        rewindAttempt?: boolean;
      },
): Promise<boolean> {
  const query = database
    .updateTable("marketing_email_recipients")
    .where("id", "=", key.id)
    .where("locked_until", "=", key.lease)
    .where("status", "=", "pending");
  let result;
  if (change.status === "sent") {
    result = await query
      .set({
        status: "sent",
        sent_at: change.at,
        locked_until: null,
        last_error: null,
      })
      .executeTakeFirst();
  } else if (change.status === "pending") {
    result = await query
      .set((eb) => ({
        due_at: change.retryAt,
        locked_until: null,
        last_error: change.error.slice(0, 500),
        ...(change.rewindAttempt
          ? { attempt_count: eb("attempt_count", "-", 1) }
          : {}),
      }))
      .executeTakeFirst();
  } else {
    result = await query
      .set({
        status: change.status,
        locked_until: null,
        last_error: change.error.slice(0, 500),
        ...(change.status === "skipped" && change.skipReason
          ? { skip_reason: change.skipReason }
          : {}),
      })
      .executeTakeFirst();
  }
  return Number(result.numUpdatedRows) > 0;
}

/**
 * Ends the rest of a checkout reminder run: every other still-pending step
 * of the order is skipped with the same reason, its lease let go. Call it
 * in the transaction that marked the step that decided it.
 */
export async function skipOtherSteps(
  trx: DatabaseExecutor,
  orderId: string,
  reason: CheckoutReminderSkipReason,
): Promise<void> {
  await trx
    .updateTable("marketing_email_recipients")
    .set({
      status: "skipped",
      skip_reason: reason,
      locked_until: null,
      last_error: `No longer needed: ${reason}`,
    })
    .where("order_id", "=", orderId)
    .where("status", "=", "pending")
    .execute();
}

/** Copies that ran out of tries while their lease was lost count as failed. */
export async function failExhausted(
  database: DatabaseExecutor,
  now: Date,
  maxAttempts: number,
) {
  await sql`
    update marketing_email_recipients
    set status = 'failed', last_error = coalesce(last_error, 'Gave up after repeated tries')
    where status = 'pending' and attempt_count >= ${maxAttempts}
      and (locked_until is null or locked_until < ${now})
  `.execute(database);
}

// --- Tracking ---

/**
 * Which copy a link or pixel means: its own id, or (for links sent before
 * recipients had ids) the email and person, which only ever name the
 * person's one broadcast-style row.
 */
export type RecipientRef =
  { recipientId: string } | { emailId: string; userId: string };

/** What a click needs: the stored blocks and the copy's course. */
export async function findClickTarget(
  database: DatabaseExecutor,
  ref: RecipientRef,
) {
  const query = database
    .selectFrom("marketing_email_recipients as r")
    .innerJoin("marketing_emails as m", "m.id", "r.email_id")
    .leftJoin("courses as c", "c.id", "r.course_id")
    .leftJoin("coupons as cp", "cp.id", "r.coupon_id")
    .select([
      "m.blocks",
      "m.name as email_name",
      "c.slug as course_slug",
      "cp.code as coupon_code",
    ]);
  return (
    (await (
      "recipientId" in ref
        ? query.where("r.id", "=", ref.recipientId)
        : query
            .where("r.email_id", "=", ref.emailId)
            .where("r.user_id", "=", ref.userId)
            .where("r.order_id", "is", null)
    ).executeTakeFirst()) ?? null
  );
}

// --- People and courses, for rendering ---

export async function findPeople(
  database: DatabaseExecutor,
  userIds: readonly string[],
) {
  if (userIds.length === 0)
    return new Map<
      string,
      { display_name: string; email: string | null; is_deleted: boolean }
    >();
  const rows = await database
    .selectFrom("users")
    .select(["id", "display_name", "email", "is_deleted"])
    .where("id", "in", [...userIds])
    .execute();
  return new Map(rows.map((row) => [row.id, row]));
}

export async function findCourses(
  database: DatabaseExecutor,
  courseIds: readonly string[],
) {
  if (courseIds.length === 0)
    return new Map<string, { title: string; slug: string }>();
  const rows = await database
    .selectFrom("courses")
    .select(["id", "title", "slug"])
    .where("id", "in", [...courseIds])
    .execute();
  return new Map(rows.map((row) => [row.id, row]));
}

/** Courses and workshops, for the audience pickers. */
export async function listAudienceOptions(database: DatabaseExecutor) {
  const [courses, workshops] = await Promise.all([
    database
      .selectFrom("courses")
      .select(["id", "title"])
      .where("deleted_at", "is", null)
      .orderBy("title")
      .limit(500)
      .execute(),
    database
      .selectFrom("workshops")
      .select(["id", "title"])
      .where("deleted_at", "is", null)
      .orderBy("created_at", "desc")
      .limit(200)
      .execute(),
  ]);
  return { courses, workshops };
}

/**
 * Stops the checkout reminders a paid order made moot: every still-pending
 * step of this order, and of the learner's other orders that hold one of
 * its courses. Call it in the payment's transaction. A step a sender has
 * leased loses its lease here, so that sender's mark no longer applies and
 * the email is not recorded as sent. Safe to repeat; returns the steps
 * skipped.
 */
export async function skipCheckoutRemindersForPaidOrder(
  trx: DatabaseExecutor,
  orderId: string,
): Promise<number> {
  const result = await sql`
    update marketing_email_recipients r
    set status = 'skipped', skip_reason = 'purchased', locked_until = null
    where r.status = 'pending'
      and r.order_id is not null
      and r.user_id = (select user_id from orders where id = ${orderId}::uuid)
      and (
        r.order_id = ${orderId}::uuid
        or r.course_id in (
          select course_id from order_items
          where order_id = ${orderId}::uuid and course_id is not null
        )
      )
  `.execute(trx);
  return Number(result.numAffectedRows ?? 0);
}
