import type {
  DatabaseExecutor as Executor,
  Database,
  WhatsAppMessageKind,
  WhatsAppMessageStatus,
} from "@veolms/database";
import { sql, type Kysely } from "kysely";

/**
 * How far along a message is. A status only moves a message forward: Meta
 * may report "delivered" before "sent", and a late "sent" must not undo it.
 */
const STATUS_RANK: Record<WhatsAppMessageStatus, number> = {
  accepted: 0,
  sent: 1,
  // After "sent" (a send can fail after it left), before "delivered" (a
  // late failure report must not undo a delivery Meta already confirmed).
  failed: 2,
  delivered: 3,
  read: 4,
  received: 4,
};

export interface OutgoingMessageRecord {
  waMessageId: string | null;
  phoneNo: string;
  userId?: string | null | undefined;
  kind: WhatsAppMessageKind;
  purpose?: string | null | undefined;
  templateName?: string | null | undefined;
  /** Never a verification code's text. */
  body?: string | null | undefined;
  status: "accepted" | "failed";
  errorCode?: string | null | undefined;
  errorMetaCode?: number | null | undefined;
  errorMessage?: string | null | undefined;
}

export async function insertOutgoingMessage(
  database: Executor,
  record: OutgoingMessageRecord,
): Promise<void> {
  await database
    .insertInto("whatsapp_messages")
    .values({
      wa_message_id: record.waMessageId,
      direction: "outgoing",
      phone_no: record.phoneNo,
      // A sign-in code has no signed-in account behind it: link the account
      // that owns the number, as for incoming messages.
      user_id:
        record.userId ??
        sql<string | null>`(
          select id from users
          where phone_no = ${record.phoneNo} and phone_verified_at is not null
          limit 1
        )`,
      kind: record.kind,
      purpose: record.purpose ?? null,
      template_name: record.templateName ?? null,
      body: record.body ?? null,
      status: record.status,
      error_code: record.errorCode ?? null,
      error_meta_code: record.errorMetaCode ?? null,
      error_message: record.errorMessage ?? null,
      status_at: new Date(),
    })
    .execute();
}

export interface StatusUpdate {
  waMessageId: string;
  status: Exclude<WhatsAppMessageStatus, "accepted" | "received">;
  at: Date;
  errorCode?: string | null | undefined;
  errorMetaCode?: number | null | undefined;
  errorMessage?: string | null | undefined;
}

/**
 * Moves a message to a later status (see STATUS_RANK). A failure only
 * replaces a message not yet delivered, and nothing but a delivery or a
 * read replaces a failure. Returns whether a row changed.
 */
export async function applyStatus(
  database: Executor,
  update: StatusUpdate,
): Promise<boolean> {
  const rank = STATUS_RANK[update.status];
  const result = await database
    .updateTable("whatsapp_messages")
    .set({
      status: update.status,
      status_at: update.at,
      updated_at: new Date(),
      ...(update.status === "failed"
        ? {
            error_code: update.errorCode ?? null,
            error_meta_code: update.errorMetaCode ?? null,
            error_message: update.errorMessage ?? null,
          }
        : {}),
    })
    .where("wa_message_id", "=", update.waMessageId)
    .where("direction", "=", "outgoing")
    .where(
      sql<number>`case status
        when 'accepted' then 0 when 'sent' then 1 when 'failed' then 2
        when 'delivered' then 3 else 4 end`,
      "<",
      rank,
    )
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}

export interface IncomingMessageRecord {
  waMessageId: string;
  phoneNo: string;
  body: string | null;
  at: Date;
}

/** Stores a message someone sent us; a repeat delivery is ignored. */
export async function insertIncomingMessage(
  database: Executor,
  record: IncomingMessageRecord,
): Promise<boolean> {
  const result = await database
    .insertInto("whatsapp_messages")
    .values({
      wa_message_id: record.waMessageId,
      direction: "incoming",
      phone_no: record.phoneNo,
      user_id: sql<string | null>`(
        select id from users
        where phone_no = ${record.phoneNo} and phone_verified_at is not null
        limit 1
      )`,
      kind: "service",
      body: record.body,
      status: "received",
      status_at: record.at,
    })
    .onConflict((conflict) => conflict.column("wa_message_id").doNothing())
    .executeTakeFirst();
  return Number(result.numInsertedOrUpdatedRows ?? 0) > 0;
}

/**
 * Records that this number wrote to us (opening the 24-hour window), and
 * optionally that they opted out of marketing.
 */
export async function touchContact(
  database: Executor,
  contact: {
    phoneNo: string;
    profileName?: string | null | undefined;
    incomingAt: Date;
    optOut?: boolean | undefined;
    optIn?: boolean | undefined;
  },
): Promise<void> {
  const optedOutAt = contact.optOut ? contact.incomingAt : null;
  const optedInAt = contact.optIn ? contact.incomingAt : null;
  await database
    .insertInto("whatsapp_contacts")
    .values({
      phone_no: contact.phoneNo,
      user_id: sql<string | null>`(
        select id from users
        where phone_no = ${contact.phoneNo} and phone_verified_at is not null
        limit 1
      )`,
      profile_name: contact.profileName ?? null,
      last_incoming_at: contact.incomingAt,
      marketing_opted_out_at: optedOutAt,
      marketing_opted_in_at: optedInAt,
    })
    .onConflict((conflict) =>
      conflict.column("phone_no").doUpdateSet({
        profile_name: sql<
          string | null
        >`coalesce(excluded.profile_name, whatsapp_contacts.profile_name)`,
        last_incoming_at: sql<Date>`greatest(whatsapp_contacts.last_incoming_at, excluded.last_incoming_at)`,
        // Opting out clears an opt-in and the other way round.
        marketing_opted_out_at: contact.optOut
          ? sql<Date | null>`excluded.marketing_opted_out_at`
          : contact.optIn
            ? sql<Date | null>`null`
            : sql<Date | null>`whatsapp_contacts.marketing_opted_out_at`,
        marketing_opted_in_at: contact.optIn
          ? sql<Date | null>`excluded.marketing_opted_in_at`
          : contact.optOut
            ? sql<Date | null>`null`
            : sql<Date | null>`whatsapp_contacts.marketing_opted_in_at`,
        updated_at: new Date(),
      }),
    )
    .execute();
}

export interface LatestCodeMessage {
  phoneNo: string;
  status: WhatsAppMessageStatus;
  errorCode: string | null;
  createdAt: Date;
}

/**
 * The newest verification-code message sent for this account to this
 * number since `since`, or undefined.
 */
export async function findLatestCodeMessage(
  database: Executor,
  query: { userId: string; phoneNo: string; since: Date },
): Promise<LatestCodeMessage | undefined> {
  const row = await database
    .selectFrom("whatsapp_messages")
    .select(["phone_no", "status", "error_code", "created_at"])
    .where("user_id", "=", query.userId)
    .where("phone_no", "=", query.phoneNo)
    .where("kind", "=", "otp")
    .where("direction", "=", "outgoing")
    .where("created_at", ">=", query.since)
    .orderBy("created_at", "desc")
    .limit(1)
    .executeTakeFirst();
  return row
    ? {
        phoneNo: row.phone_no,
        status: row.status,
        errorCode: row.error_code,
        createdAt: row.created_at,
      }
    : undefined;
}

// Webhook events

export async function insertWebhookEvent(
  database: Executor,
  payload: Record<string, unknown>,
): Promise<string> {
  const row = await database
    .insertInto("whatsapp_webhook_events")
    .values({ payload: JSON.stringify(payload) })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

export interface PendingWebhookEvent {
  id: string;
  payload: Record<string, unknown>;
}

/**
 * Takes up to `limit` unprocessed events received before `receivedBefore`,
 * locked so two API servers never process the same one. Run inside a
 * transaction; the lock holds until it ends.
 */
export async function lockPendingWebhookEvents(
  database: Executor,
  options: { limit: number; receivedBefore: Date; maxAttempts: number },
): Promise<PendingWebhookEvent[]> {
  const rows = await database
    .selectFrom("whatsapp_webhook_events")
    .select(["id", "payload"])
    .where("processed_at", "is", null)
    .where("received_at", "<=", options.receivedBefore)
    .where("attempts", "<", options.maxAttempts)
    .orderBy("received_at")
    .limit(options.limit)
    .forUpdate()
    .skipLocked()
    .execute();
  return rows.map((row) => ({ id: row.id, payload: row.payload }));
}

/** Locks one event, unless it is processed or another server has it. */
export async function lockWebhookEvent(
  database: Executor,
  id: string,
): Promise<PendingWebhookEvent | undefined> {
  const row = await database
    .selectFrom("whatsapp_webhook_events")
    .select(["id", "payload"])
    .where("id", "=", id)
    .where("processed_at", "is", null)
    .forUpdate()
    .skipLocked()
    .executeTakeFirst();
  return row ? { id: row.id, payload: row.payload } : undefined;
}

export async function markWebhookEventProcessed(
  database: Executor,
  id: string,
): Promise<void> {
  await database
    .updateTable("whatsapp_webhook_events")
    .set({
      processed_at: new Date(),
      attempts: sql<number>`attempts + 1`,
      last_error: null,
    })
    .where("id", "=", id)
    .execute();
}

export async function markWebhookEventFailed(
  database: Kysely<Database>,
  id: string,
  error: string,
): Promise<void> {
  await database
    .updateTable("whatsapp_webhook_events")
    .set({
      attempts: sql<number>`attempts + 1`,
      last_error: error.slice(0, 500),
    })
    .where("id", "=", id)
    .execute();
}

/**
 * Deletes the record of every WhatsApp message (sent or received) older
 * than `before`; returns how many. Opt-outs live in `whatsapp_contacts`
 * and are kept.
 */
export async function purgeMessages(
  database: Kysely<Database>,
  before: Date,
): Promise<number> {
  const result = await database
    .deleteFrom("whatsapp_messages")
    .where("created_at", "<", before)
    .executeTakeFirst();
  return Number(result.numDeletedRows);
}

/** Deletes events received before `before`; returns how many. */
export async function purgeWebhookEvents(
  database: Kysely<Database>,
  before: Date,
): Promise<number> {
  const result = await database
    .deleteFrom("whatsapp_webhook_events")
    .where("received_at", "<", before)
    .executeTakeFirst();
  return Number(result.numDeletedRows);
}

/** The number a message of ours went to. */
export async function findMessagePhone(
  database: Executor,
  waMessageId: string,
): Promise<string | undefined> {
  const row = await database
    .selectFrom("whatsapp_messages")
    .select("phone_no")
    .where("wa_message_id", "=", waMessageId)
    .executeTakeFirst();
  return row?.phone_no;
}

/** Numbers we sent something to since `since`, as a subquery. */
export function messagedPhonesSince(since: Date) {
  return sql<{ phone_no: string }>`
    select phone_no from whatsapp_messages
    where direction = 'outgoing' and status <> 'failed'
      and created_at > ${since}
  `;
}

/** Records that this number agreed to offers, or wants no more. */
export async function setMarketingConsent(
  database: Executor,
  consent: { phoneNo: string; agreed: boolean; at: Date },
): Promise<void> {
  const times = {
    marketing_opted_in_at: consent.agreed ? consent.at : null,
    marketing_opted_out_at: consent.agreed ? null : consent.at,
  };
  await database
    .insertInto("whatsapp_contacts")
    .values({
      phone_no: consent.phoneNo,
      user_id: sql<string | null>`(
        select id from users
        where phone_no = ${consent.phoneNo} and phone_verified_at is not null
        limit 1
      )`,
      profile_name: null,
      last_incoming_at: null,
      ...times,
    })
    .onConflict((conflict) =>
      conflict
        .column("phone_no")
        .doUpdateSet({ ...times, updated_at: new Date() }),
    )
    .execute();
}

/** Offers wanted again, by someone who had stopped them. */
export async function resumeMarketing(
  database: Executor,
  phoneNo: string,
  at: Date,
): Promise<void> {
  await database
    .updateTable("whatsapp_contacts")
    .set({
      marketing_opted_in_at: at,
      marketing_opted_out_at: null,
      updated_at: new Date(),
    })
    .where("phone_no", "=", phoneNo)
    .where("marketing_opted_out_at", "<=", at)
    .execute();
}

/** The account's verified mobile number, and whether it takes offers. */
export async function findOffersConsent(
  database: Executor,
  userId: string,
): Promise<{ phoneNo: string; agreed: boolean } | undefined> {
  const row = await database
    .selectFrom("users as u")
    .leftJoin("whatsapp_contacts as c", "c.phone_no", "u.phone_no")
    .select([
      "u.phone_no",
      "c.marketing_opted_in_at",
      "c.marketing_opted_out_at",
    ])
    .where("u.id", "=", userId)
    .where("u.phone_verified_at", "is not", null)
    .executeTakeFirst();
  if (!row?.phone_no) return undefined;
  const optedIn = row.marketing_opted_in_at;
  const optedOut = row.marketing_opted_out_at;
  return {
    phoneNo: row.phone_no,
    agreed: Boolean(optedIn && (!optedOut || optedIn > optedOut)),
  };
}
