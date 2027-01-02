import type { WhatsAppChatMessageType } from "@veolms/contracts";
import type {
  DatabaseExecutor as Executor,
  Database,
  WhatsAppMedia,
  WhatsAppMessageKind,
  WhatsAppMessageStatus,
} from "@veolms/database";
import type { WhatsAppSendResult } from "@veolms/services";
import { sql, type Kysely } from "kysely";

import { isCursorUuid } from "../../lib/keyset.ts";
import {
  forgetWhatsAppStops,
  phoneMarkerOf,
  STOPPED,
} from "./whatsapp-optout-markers.ts";

/**
 * How far along a message is. A status only moves a message forward: Meta
 * may report "delivered" before "sent", and a late "sent" must not undo it.
 */
const STATUS_RANK: Record<WhatsAppMessageStatus, number> = {
  pending: -1,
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
  status: Exclude<WhatsAppMessageStatus, "received">;
  errorCode?: string | null | undefined;
  errorMetaCode?: number | null | undefined;
  errorMessage?: string | null | undefined;
  /** Who wrote it in Chat, and their own id for it. */
  sentBy?: string | null | undefined;
  clientId?: string | null | undefined;
}

/** What the message log keeps of a send's answer. */
export const sendOutcome = (result: WhatsAppSendResult) => ({
  waMessageId: result.status === "sent" ? result.messageId : null,
  status:
    result.status === "failed" ? ("failed" as const) : ("accepted" as const),
  ...(result.status === "failed"
    ? {
        errorCode: result.code,
        errorMetaCode: result.metaCode,
        errorMessage: result.message.slice(0, 500),
      }
    : {}),
});

/** The account that owns a number. */
const ownerOf = (phoneNo: string) => sql<string | null>`(
  select id from users
  where phone_no = ${phoneNo} and phone_verified_at is not null
  limit 1
)`;

/** Returns the new rows' ids; a `clientId` already stored is left alone. */
export async function insertOutgoingMessages(
  database: Executor,
  records: readonly OutgoingMessageRecord[],
): Promise<string[]> {
  if (!records.length) return [];
  const rows = await database
    .insertInto("whatsapp_messages")
    .values(
      records.map((record) => ({
        wa_message_id: record.waMessageId,
        direction: "outgoing" as const,
        phone_no: record.phoneNo,
        // A sign-in code has no signed-in account behind it.
        user_id: record.userId ?? ownerOf(record.phoneNo),
        kind: record.kind,
        purpose: record.purpose ?? null,
        template_name: record.templateName ?? null,
        message_type: record.templateName ? "template" : "text",
        sent_by: record.sentBy ?? null,
        client_id: record.clientId ?? null,
        body: record.body ?? null,
        status: record.status,
        error_code: record.errorCode ?? null,
        error_meta_code: record.errorMetaCode ?? null,
        error_message: record.errorMessage ?? null,
        status_at: new Date(),
      })),
    )
    .onConflict((conflict) => conflict.column("client_id").doNothing())
    .returning("id")
    .execute();
  return rows.map((row) => row.id);
}

/**
 * How a `pending` send ended. A status Meta reported meanwhile stays: it
 * knows better than the send's own answer.
 */
export async function settleSend(
  database: Executor,
  id: string,
  outcome: Pick<
    OutgoingMessageRecord,
    "waMessageId" | "status" | "errorCode" | "errorMetaCode" | "errorMessage"
  >,
): Promise<void> {
  await sql`
    update whatsapp_messages
    set wa_message_id = coalesce(wa_message_id, ${outcome.waMessageId}),
      status = case when status = 'pending' then ${outcome.status} else status end,
      error_code = case when status = 'pending' then ${outcome.errorCode ?? null} else error_code end,
      error_meta_code = case when status = 'pending' then ${outcome.errorMetaCode ?? null}::int else error_meta_code end,
      error_message = case when status = 'pending' then ${outcome.errorMessage ?? null} else error_message end,
      status_at = now(), updated_at = now()
    where id = ${id}
  `.execute(database);
}

/**
 * A chat message whose send we never heard the end of (this server stopped,
 * or Meta did not answer) is known by the reference Meta reports back: its
 * row gets Meta's id, so the status applies to it. Returns those chats.
 */
export async function attachReferences(
  database: Executor,
  statuses: readonly {
    waMessageId: string;
    reference?: string | undefined;
  }[],
): Promise<{ phoneNo: string; at: Date }[]> {
  const known = new Map(
    statuses.flatMap(({ reference, waMessageId }) =>
      isCursorUuid(reference) ? [[reference, waMessageId] as const] : [],
    ),
  );
  if (!known.size) return [];
  const { rows } = await sql<{ phone_no: string; created_at: Date }>`
    update whatsapp_messages m
    set wa_message_id = e.wa_message_id, updated_at = now(),
      status = 'pending', error_code = null, error_message = null
    from unnest(
      ${sql.val([...known.keys()])}::uuid[],
      ${sql.val([...known.values()])}::text[]
    ) as e(id, wa_message_id)
    where m.id = e.id and m.purpose = 'chat' and m.wa_message_id is null
      -- A send Meta refused has its code, and never a status.
      and m.error_meta_code is null
    returning m.phone_no, m.created_at
  `.execute(database);
  return rows.map((row) => ({ phoneNo: row.phone_no, at: row.created_at }));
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
 * Moves messages to a later status (see STATUS_RANK). A failure only
 * replaces a message not yet delivered, and nothing but a delivery or a
 * read replaces a failure. True when a chat message moved.
 */
export async function applyStatuses(
  database: Executor,
  updates: readonly StatusUpdate[],
): Promise<boolean> {
  // One message's furthest status is all that counts.
  const furthest = new Map<string, StatusUpdate>();
  for (const update of updates) {
    const known = furthest.get(update.waMessageId);
    if (!known || STATUS_RANK[update.status] > STATUS_RANK[known.status]) {
      furthest.set(update.waMessageId, update);
    }
  }
  if (!furthest.size) return false;
  const rows = [...furthest.values()];
  const failure = <T>(row: StatusUpdate, value: T | null | undefined) =>
    row.status === "failed" ? (value ?? null) : null;
  const moved = await sql<{ purpose: string | null }>`
    with e as (
      select * from unnest(
        ${sql.val(rows.map((row) => row.waMessageId))}::text[],
        ${sql.val(rows.map((row) => row.status))}::text[],
        ${sql.val(rows.map((row) => STATUS_RANK[row.status]))}::int[],
        ${sql.val(rows.map((row) => row.at))}::timestamptz[],
        ${sql.val(rows.map((row) => failure(row, row.errorCode)))}::text[],
        ${sql.val(rows.map((row) => failure(row, row.errorMetaCode)))}::int[],
        ${sql.val(rows.map((row) => failure(row, row.errorMessage)))}::text[]
      ) as e(wa_message_id, status, rank, at, error_code, error_meta_code,
        error_message)
    ), held as (
      -- Always in the same order, so two servers never wait for each other.
      select id from whatsapp_messages
      where wa_message_id in (select wa_message_id from e)
        and direction = 'outgoing'
      order by id for update
    )
    update whatsapp_messages m
    set status = e.status, status_at = e.at, updated_at = now(),
      error_code = coalesce(e.error_code, m.error_code),
      error_meta_code = coalesce(e.error_meta_code, m.error_meta_code),
      error_message = coalesce(e.error_message, m.error_message)
    from e, held
    where m.wa_message_id = e.wa_message_id and held.id = m.id
      and case m.status
        when 'pending' then -1 when 'accepted' then 0 when 'sent' then 1
        when 'failed' then 2 when 'delivered' then 3 else 4 end < e.rank
    returning m.purpose
  `.execute(database);
  return moved.rows.some((row) => row.purpose === "chat");
}

export interface IncomingMessageRecord {
  waMessageId: string;
  phoneNo: string;
  body: string | null;
  type: WhatsAppChatMessageType;
  media?: WhatsAppMedia | undefined;
  at: Date;
}

/**
 * Stores messages people sent us; a repeat delivery is ignored. Returns the
 * ids of the new ones.
 */
/**
 * Meta's times are whole seconds: several messages of one second are set a
 * millisecond apart, so they keep the order they came in.
 */
const inOrder = (phoneNo: string, at: Date, before: number) => sql<Date>`(
  select coalesce(max(m.created_at) + interval '1 millisecond', ${at}::timestamptz)
    + ${before} * interval '1 millisecond'
  from whatsapp_messages m
  where m.phone_no = ${phoneNo} and m.kind <> 'otp' and m.direction = 'incoming'
    and m.created_at >= ${at}::timestamptz
    and m.created_at < ${at}::timestamptz + interval '1 second'
)`;

export async function insertIncomingMessages(
  database: Executor,
  records: readonly IncomingMessageRecord[],
): Promise<Set<string>> {
  if (!records.length) return new Set();
  const together = new Map<string, number>();
  const place = ({ phoneNo, at }: IncomingMessageRecord) => {
    const key = `${phoneNo} ${at.getTime()}`;
    const before = together.get(key) ?? 0;
    together.set(key, before + 1);
    return before;
  };
  const rows = await database
    .insertInto("whatsapp_messages")
    .values(
      records.map((record) => ({
        wa_message_id: record.waMessageId,
        direction: "incoming" as const,
        phone_no: record.phoneNo,
        user_id: ownerOf(record.phoneNo),
        kind: "service" as const,
        body: record.body,
        message_type: record.type,
        media: record.media ? JSON.stringify(record.media) : null,
        status: "received" as const,
        status_at: record.at,
        // Their time, so a chat reads in the order it was written.
        created_at: inOrder(record.phoneNo, record.at, place(record)),
      })),
    )
    .onConflict((conflict) => conflict.column("wa_message_id").doNothing())
    .returning("wa_message_id")
    .execute();
  return new Set(rows.map((row) => row.wa_message_id!));
}

export interface ContactNews {
  phoneNo: string;
  profileName: string | null;
  incomingAt: Date;
  /** Null for what is no message of the chat (a reaction). */
  messageAt: Date | null;
  /** How many of these the team still has to read. */
  unread: number;
}

const later = <T extends Date | null>(a: T, b: T) =>
  a && (!b || a > b) ? a : b;

/**
 * Records that these numbers wrote to us, opening the 24-hour window, and
 * counts what is unread. Returns the chats that had nothing unread before.
 */
export async function touchContacts(
  database: Executor,
  contacts: readonly ContactNews[],
): Promise<{ id: string; phoneNo: string }[]> {
  const latest = new Map<string, ContactNews>();
  for (const contact of contacts) {
    const known = latest.get(contact.phoneNo);
    latest.set(contact.phoneNo, {
      phoneNo: contact.phoneNo,
      profileName: contact.profileName ?? known?.profileName ?? null,
      incomingAt: later(contact.incomingAt, known?.incomingAt ?? new Date(0)),
      messageAt: later(contact.messageAt, known?.messageAt ?? null),
      unread: contact.unread + (known?.unread ?? 0),
    });
  }
  if (!latest.size) return [];
  const rows = await database
    .insertInto("whatsapp_contacts")
    .values(
      sortedByPhone(latest.values()).map((contact) => ({
        phone_no: contact.phoneNo,
        user_id: ownerOf(contact.phoneNo),
        profile_name: contact.profileName,
        last_incoming_at: contact.incomingAt,
        last_message_at: contact.messageAt,
        unread_count: contact.unread,
        needs_reply: contact.unread > 0,
        marketing_opted_out_at: null,
        marketing_opted_in_at: null,
      })),
    )
    .onConflict((conflict) =>
      conflict.column("phone_no").doUpdateSet({
        profile_name: sql<
          string | null
        >`coalesce(excluded.profile_name, whatsapp_contacts.profile_name)`,
        last_incoming_at: sql<Date>`greatest(whatsapp_contacts.last_incoming_at, excluded.last_incoming_at)`,
        last_message_at: sql<Date>`greatest(whatsapp_contacts.last_message_at, excluded.last_message_at)`,
        unread_count: sql<number>`whatsapp_contacts.unread_count + excluded.unread_count`,
        needs_reply: sql<boolean>`whatsapp_contacts.needs_reply or excluded.needs_reply`,
        updated_at: new Date(),
      }),
    )
    .returning(["id", "phone_no", "unread_count"])
    .execute();
  // The row is locked by the write, so only one server sees it turn unread.
  return rows
    .filter((row) => {
      const added = latest.get(row.phone_no)!.unread;
      return added > 0 && row.unread_count === added;
    })
    .map((row) => ({ id: row.id, phoneNo: row.phone_no }));
}

/** A number the team wants to write to. Says nothing of its consent. */
export async function addContact(
  database: Executor,
  phoneNo: string,
): Promise<void> {
  await database
    .insertInto("whatsapp_contacts")
    .values({
      phone_no: phoneNo,
      user_id: ownerOf(phoneNo),
      profile_name: null,
      last_incoming_at: null,
      marketing_opted_in_at: null,
      marketing_opted_out_at: null,
    })
    .onConflict((conflict) => conflict.column("phone_no").doNothing())
    .execute();
}

/**
 * A message of the team's, written `at`: the chat moves up and is answered,
 * unless they have written since.
 */
export async function markAnswered(
  database: Executor,
  chats: readonly { phoneNo: string; at: Date }[],
): Promise<void> {
  if (!chats.length) return;
  await sql`
    update whatsapp_contacts c
    set last_message_at = greatest(c.last_message_at, date_trunc('milliseconds', e.at)),
      needs_reply = c.needs_reply and coalesce(c.last_incoming_at > e.at, false),
      updated_at = now()
    from unnest(
      ${sql.val(chats.map((chat) => chat.phoneNo))}::text[],
      ${sql.val(chats.map((chat) => chat.at))}::timestamptz[]
    ) as e(phone_no, at)
    where c.phone_no = e.phone_no
  `.execute(database);
}

/** One order for everyone, so two servers never wait for each other. */
const sortedByPhone = <T extends { phoneNo: string }>(rows: Iterable<T>) =>
  [...rows].sort((a, b) => (a.phoneNo < b.phoneNo ? -1 : 1));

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

export async function insertWebhookEvents(
  database: Executor,
  payloads: readonly Record<string, unknown>[],
): Promise<string[]> {
  const rows = await database
    .insertInto("whatsapp_webhook_events")
    .values(payloads.map((payload) => ({ payload: JSON.stringify(payload) })))
    .returning("id")
    .execute();
  return rows.map((row) => row.id);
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

/**
 * Locks these events, oldest first, leaving out those already processed and
 * those another server has.
 */
export async function lockWebhookEvents(
  database: Executor,
  ids: readonly string[],
): Promise<PendingWebhookEvent[]> {
  return await database
    .selectFrom("whatsapp_webhook_events")
    .select(["id", "payload"])
    .where("id", "in", [...ids])
    .where("processed_at", "is", null)
    .orderBy("received_at")
    .forUpdate()
    .skipLocked()
    .execute();
}

export async function markWebhookEventsProcessed(
  database: Executor,
  ids: readonly string[],
): Promise<void> {
  await database
    .updateTable("whatsapp_webhook_events")
    .set({
      processed_at: new Date(),
      attempts: sql<number>`attempts + 1`,
      last_error: null,
    })
    .where("id", "in", [...ids])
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

/** The numbers these messages of ours went to, by message id. */
export async function findMessagePhones(
  database: Executor,
  waMessageIds: readonly string[],
): Promise<Map<string, string>> {
  if (!waMessageIds.length) return new Map();
  const rows = await database
    .selectFrom("whatsapp_messages")
    .select(["wa_message_id", "phone_no"])
    .where("wa_message_id", "in", [...waMessageIds])
    .execute();
  return new Map(rows.map((row) => [row.wa_message_id!, row.phone_no]));
}

/** Numbers we sent something to since `since`, as a subquery. */
export function messagedPhonesSince(since: Date) {
  return sql<{ phone_no: string }>`
    select phone_no from whatsapp_messages
    where direction = 'outgoing' and status <> 'failed'
      -- A reply inside the 24 hours is no part of Meta's limit.
      and kind <> 'service'
      and created_at > ${since}
  `;
}

export interface MarketingConsent {
  phoneNo: string;
  agreed: boolean;
  at: Date;
}

/**
 * What a choice that waited must pass to count: it is not older than the one
 * we have. Part of the write itself, so that a choice saved in the same
 * moment is seen. Meta gives whole seconds, so in the same second as a choice
 * in settings nobody knows which came first: then a stop counts, a yes not.
 */
const NOT_OLDER = sql<boolean>`
  coalesce(excluded.marketing_opted_in_at, excluded.marketing_opted_out_at) >=
  case when excluded.marketing_opted_out_at is null
    then coalesce(greatest(whatsapp_contacts.marketing_opted_in_at,
      whatsapp_contacts.marketing_opted_out_at), '-infinity')
    else coalesce(date_trunc('second', greatest(
      whatsapp_contacts.marketing_opted_in_at,
      whatsapp_contacts.marketing_opted_out_at)), '-infinity')
  end`;

/**
 * Records who agreed to offers, and who wants no more. The last one counts:
 * the one that arrives last, or with `waited` (choices read late, when their
 * account is deleted) the one that was said last.
 */
export async function setMarketingConsents(
  database: Executor,
  consents: readonly MarketingConsent[],
  { waited = false } = {},
): Promise<void> {
  const last = new Map(consents.map((consent) => [consent.phoneNo, consent]));
  if (!last.size) return;
  const written = await database
    .insertInto("whatsapp_contacts")
    .values(
      sortedByPhone(last.values()).map(({ phoneNo, agreed, at }) => ({
        phone_no: phoneNo,
        user_id: ownerOf(phoneNo),
        profile_name: null,
        last_incoming_at: null,
        // Opting out clears an opt-in and the other way round.
        marketing_opted_in_at: agreed ? at : null,
        marketing_opted_out_at: agreed ? null : at,
      })),
    )
    .onConflict((conflict) => {
      const update = conflict.column("phone_no").doUpdateSet({
        marketing_opted_in_at: sql<Date | null>`excluded.marketing_opted_in_at`,
        marketing_opted_out_at: sql<Date | null>`excluded.marketing_opted_out_at`,
        updated_at: new Date(),
      });
      return waited ? update.where(NOT_OLDER) : update;
    })
    .returning("phone_no")
    .execute();
  await forgetWhatsAppStops(
    database,
    written.flatMap(({ phone_no }) => {
      const one = last.get(phone_no);
      return one?.agreed ? [one] : [];
    }),
  );
}

/**
 * People who agreed to offers by signing up or adding their number, or who the
 * academy says agreed. What they told us themselves stays: a stop is never
 * undone by this, nor that of a deleted account.
 */
export async function addListConsents(
  database: Executor,
  phones: readonly string[],
  at: Date,
): Promise<void> {
  if (!phones.length) return;
  await sql`
    insert into whatsapp_contacts (phone_no, user_id, marketing_opted_in_at)
    select e.phone_no, u.id, ${at}::timestamptz
    from unnest(${sql.val(phones)}::text[]) as e(phone_no)
    left join users u on u.phone_no = e.phone_no
    where not exists (
      select 1 from whatsapp_optout_markers w
      where w.phone_hash = ${phoneMarkerOf(sql`e.phone_no`)})
    order by e.phone_no
    on conflict (phone_no) do update
    set marketing_opted_in_at = excluded.marketing_opted_in_at,
      updated_at = now()
    where whatsapp_contacts.marketing_opted_in_at is null
      and whatsapp_contacts.marketing_opted_out_at is null
  `.execute(database);
}

/**
 * Offers wanted again, by people who had stopped them. Not a first yes: who
 * stopped with an account since deleted is then as if never asked.
 */
export async function resumeMarketing(
  database: Executor,
  resumed: readonly { phoneNo: string; at: Date }[],
): Promise<void> {
  if (!resumed.length) return;
  await sql`
    update whatsapp_contacts c
    set marketing_opted_in_at = e.at, marketing_opted_out_at = null,
      updated_at = now()
    from unnest(
      ${sql.val(resumed.map((person) => person.phoneNo))}::text[],
      ${sql.val(resumed.map((person) => person.at))}::timestamptz[]
    ) as e(phone_no, at)
    where c.phone_no = e.phone_no and c.marketing_opted_out_at <= e.at
  `.execute(database);
  await forgetWhatsAppStops(database, resumed);
}

/** The account's verified mobile number, and whether it takes offers. */
export async function findOffersConsent(
  database: Executor,
  userId: string,
): Promise<{ phoneNo: string; agreed: boolean } | undefined> {
  const row = await database
    .selectFrom("users as u")
    .leftJoin("whatsapp_contacts as k", "k.phone_no", "u.phone_no")
    .leftJoin("whatsapp_optout_markers as w", (join) =>
      join.on("w.phone_hash", "=", phoneMarkerOf(sql.ref("u.phone_no"))),
    )
    .select(["u.phone_no", "k.marketing_opted_in_at", STOPPED.as("stopped")])
    .where("u.id", "=", userId)
    .where("u.phone_verified_at", "is not", null)
    .executeTakeFirst();
  if (!row?.phone_no) return undefined;
  return {
    phoneNo: row.phone_no,
    agreed: Boolean(row.marketing_opted_in_at) && !row.stopped,
  };
}
