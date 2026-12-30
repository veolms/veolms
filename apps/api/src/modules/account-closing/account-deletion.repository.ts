import type { DatabaseExecutor, Json } from "@veolms/database";
import { sql, type RawBuilder } from "kysely";

import { assistantAndNoticesIds } from "./account-closing.repository.ts";

/**
 * Erasing one learner, step by step. `docs/account-deletion.md` lists every
 * place that holds a person and what happens to it here; a test compares that
 * list with the real database.
 *
 * Every step runs in the one transaction of `account-deletion.service.ts`,
 * with the account's row held: whatever someone else adds for this account
 * meanwhile waits for it, and is then refused by its foreign key.
 */

/** What stands where a post had words, when others answered it. */
const REMOVED_TEXT = "This comment was removed.";

const uuids = (ids: readonly string[]) => sql`${[...ids]}::uuid[]`;
const texts = (values: readonly string[]) => sql`${[...values]}::text[]`;

/** A name or number, to find as it is inside a pattern. */
const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\-]/gu, "\\$&");

async function ids(
  trx: DatabaseExecutor,
  query: RawBuilder<{ id: string }>,
): Promise<string[]> {
  return (await query.execute(trx)).rows.map((row) => row.id);
}

export interface DeletionCounts {
  courses: number;
  certificates: number;
  posts: number;
  notes: number;
  messages: number;
  tickets: number;
  files: number;
  orders: number;
}

/** What the person has, in numbers: shown before, and kept in the audit. */
export async function countForDeletion(
  database: DatabaseExecutor,
  userId: string,
): Promise<DeletionCounts> {
  const result = await sql<Record<keyof DeletionCounts, string>>`
    select
      (select count(*) from enrollments where user_id = ${userId}) as courses,
      (select count(*) from certificates where user_id = ${userId}) as certificates,
      (select count(*) from learning_threads where user_id = ${userId})
        + (select count(*) from learning_replies where user_id = ${userId}) as posts,
      (select count(*) from learning_notes where user_id = ${userId}) as notes,
      (select count(*) from chat_messages
        where sender_id = ${userId} and deleted_at is null) as messages,
      (select count(*) from support_tickets where user_id = ${userId}) as tickets,
      (select count(*) from learning_attachments where owner_id = ${userId})
        + (select count(*) from chat_uploads where owner_id = ${userId})
        + (select count(*) from support_attachments where owner_id = ${userId})
        + (select count(*) from user_avatars
            where user_id = ${userId} and source = 'upload') as files,
      (select count(*) from orders where user_id = ${userId}) as orders
  `.execute(database);
  return Object.fromEntries(
    Object.entries(result.rows[0]!).map(([key, value]) => [key, Number(value)]),
  ) as unknown as DeletionCounts;
}

/**
 * Whether other people's work hangs on this account: deleting the row would
 * delete its courses, coding questions, media, quizzes and workshops too.
 */
export async function ownsAcademyContent(
  database: DatabaseExecutor,
  userId: string,
): Promise<boolean> {
  const result = await sql<{ owns: boolean }>`
    select (
      exists (select 1 from courses where creator_id = ${userId})
      or exists (select 1 from coding_exercises where creator_id = ${userId})
      or exists (select 1 from quizzes where creator_id = ${userId})
      or exists (select 1 from media_assets where owner_id = ${userId})
      or exists (select 1 from workshops
        where host_user_id = ${userId} or created_by = ${userId})
      or exists (select 1 from course_include_options where owner_id = ${userId})
      or exists (select 1 from youtube_import_jobs where owner_id = ${userId})
      or exists (select 1 from creator_payment_configs where creator_id = ${userId})
    ) as owns
  `.execute(database);
  return result.rows[0]!.owns;
}

/** A refund, or a payment event, that is not finished. */
export async function hasOpenMoney(
  database: DatabaseExecutor,
  userId: string,
): Promise<boolean> {
  const result = await sql<{ open: boolean }>`
    select (
      exists (select 1 from orders
        where user_id = ${userId} and status = 'payment_processing')
      or exists (select 1 from refunds r join orders o on o.id = r.order_id
        where o.user_id = ${userId} and r.status = 'pending')
      or exists (select 1 from refund_requests
        where user_id = ${userId} and status = 'pending')
      or exists (select 1 from refund_held_access where user_id = ${userId})
      or exists (select 1 from webhook_events e
        where e.processed_at is null and e.dead_at is null
          and exists (select 1 from payments p join orders o on o.id = p.order_id
            where o.user_id = ${userId} and (
              position(p.gateway_order_id in e.payload::text) > 0
              or position(p.gateway_payment_id in e.payload::text) > 0)))
    ) as open
  `.execute(database);
  return result.rows[0]!.open;
}

/**
 * A row nobody can sign in to, hidden everywhere as a closed account is. It
 * holds what must stay. The payments and the emptied posts each get their
 * own: what others wrote under a post must not lead to the payments.
 */
export async function createDeletedUser(
  trx: DatabaseExecutor,
): Promise<string> {
  const [row] = await sql<{ id: string }>`
    insert into users
      (id, username, display_name, email, phone_no, mfa_mandatory, is_deleted)
    values (
      gen_random_uuid(),
      'deleted_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20),
      'Deleted user', null, null, false, true
    )
    returning id
  `
    .execute(trx)
    .then((result) => result.rows);
  return row!.id;
}

/**
 * The fields of a payment company's message that say nothing about a person.
 * A list of what stays, so a field we have never seen is removed.
 */
const PAYMENT_FIELDS = new Set(
  `id entity event event_type type status method provider amount amount_paid
  amount_due amount_refunded base_amount base_currency currency fee tax
  captured international refund_status order_id orderId payment_id paymentId
  refund_id refundId invoice_id gatewayOrderId gatewayPaymentId gatewayRefundId
  gateway_order_id gateway_payment_id error_code error_reason error_source
  error_step created_at createdAt occurred_at paid_at attempts receipt
  refunded_by account_id contains payload payment order refund speed_processed
  speed_requested settlement_id amountMinor eventId`.split(/\s+/u),
);

export function withoutPerson(value: unknown): Json {
  if (Array.isArray(value)) return value.map(withoutPerson);
  if (value === null || typeof value !== "object") return value as Json;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => PAYMENT_FIELDS.has(key))
      .map(([key, item]) => [key, withoutPerson(item)]),
  ) as Json;
}

/** Moves what the law needs to the nameless account, without the person. */
export async function keepPaymentsNameless(
  trx: DatabaseExecutor,
  userId: string,
  keeperId: string,
): Promise<void> {
  const orderIds = await ids(
    trx,
    sql`select id from orders where user_id = ${userId}`,
  );
  if (orderIds.length === 0) return;

  const attempts = await sql<{ id: string; raw_payload: Json }>`
    select a.id, a.raw_payload from payment_attempts a
    join payments p on p.id = a.payment_id
    where p.order_id = any(${uuids(orderIds)}) and a.raw_payload is not null
  `.execute(trx);
  for (const row of attempts.rows) {
    await sql`
      update payment_attempts
      set raw_payload = ${JSON.stringify(withoutPerson(row.raw_payload))}::jsonb
      where id = ${row.id}
    `.execute(trx);
  }

  const numbers = await ids(
    trx,
    sql`select unnest(array[gateway_order_id, gateway_payment_id]) as id
      from payments where order_id = any(${uuids(orderIds)})`,
  );
  const events =
    numbers.filter(Boolean).length === 0
      ? { rows: [] }
      : await sql<{ id: string; payload: Json }>`
    select id, payload from webhook_events
    where payload::text ~ ${`(${numbers.filter(Boolean).map(escaped).join("|")})`}
  `.execute(trx);
  for (const row of events.rows) {
    await sql`
      update webhook_events
      set payload = ${JSON.stringify(withoutPerson(row.payload))}::jsonb
      where id = ${row.id}
    `.execute(trx);
  }

  // How they paid ("upi") stays; their UPI address or card does not.
  await sql`
    update payments set payment_method = case
      when jsonb_typeof(payment_method) = 'object' and payment_method ? 'method'
        then jsonb_build_object('method', payment_method -> 'method')
      when jsonb_typeof(payment_method) = 'string' then payment_method
      else null end
    where order_id = any(${uuids(orderIds)}) and payment_method is not null
  `.execute(trx);
  await sql`
    update refunds set reason = null
    where order_id = any(${uuids(orderIds)}) and reason is not null
  `.execute(trx);
  await sql`
    update refund_requests
    set user_id = ${keeperId}, reason = 'Removed', admin_notes = null
    where user_id = ${userId}
  `.execute(trx);
  await sql`
    update manual_payment_requests
    set user_id = ${keeperId}, transaction_reference = 'Removed',
      admin_notes = null, proof_media_id = null
    where user_id = ${userId}
  `.execute(trx);
  await sql`update credit_notes set user_id = ${keeperId} where user_id = ${userId}`.execute(
    trx,
  );
  await sql`update coupon_redemptions set user_id = ${keeperId} where user_id = ${userId}`.execute(
    trx,
  );
  await sql`update order_item_courses set user_id = ${keeperId} where user_id = ${userId}`.execute(
    trx,
  );
  // The stored invoice names them; the next one asked for says "Deleted user".
  await sql`
    update orders set user_id = ${keeperId}, gstin = null,
      idempotency_key = null, invoice_pdf_key = null
    where user_id = ${userId}
  `.execute(trx);
}

/** The files to remove later. A key something else still uses is left out. */
export async function saveFilesToDelete(
  trx: DatabaseExecutor,
  keys: readonly string[],
): Promise<void> {
  if (keys.length === 0) return;
  await sql`
    insert into account_deletion_files (storage_key)
    select distinct key from unnest(${texts(keys)}) as key
    where not exists (select 1 from chat_uploads where storage_key = key)
      and not exists (select 1 from task_attachments where storage_key = key)
      and not exists (select 1 from learning_attachments where storage_key = key)
      and not exists (select 1 from support_attachments where storage_key = key)
  `.execute(trx);
}

export async function saveFolderToDelete(
  trx: DatabaseExecutor,
  prefix: string,
): Promise<void> {
  await trx
    .insertInto("account_deletion_files")
    .values({ storage_key: prefix, is_prefix: true })
    .execute();
}

export async function invoiceFileKeys(
  trx: DatabaseExecutor,
  userId: string,
): Promise<string[]> {
  return ids(
    trx,
    sql`select invoice_pdf_key as id from orders
      where user_id = ${userId} and invoice_pdf_key is not null`,
  );
}

/**
 * Questions, comments, replies and notes. One that others answered stays,
 * emptied, so that their answers stay; the rest goes.
 */
export async function erasePosts(
  trx: DatabaseExecutor,
  userId: string,
  username: string,
  keeper: () => Promise<string>,
): Promise<{ postIds: string[]; fileKeys: string[] }> {
  const threads = await ids(
    trx,
    sql`select id from learning_threads where user_id = ${userId} for update`,
  );
  const replies = await ids(
    trx,
    sql`select id from learning_replies where user_id = ${userId} for update`,
  );
  const notes = await ids(
    trx,
    sql`select id from learning_notes where user_id = ${userId}`,
  );
  const postIds = [...threads, ...replies, ...notes];

  const fileKeys = await ids(
    trx,
    sql`delete from learning_attachments
      where owner_id = ${userId} returning storage_key as id`,
  );

  // Likes others gave to what goes, and the learner's own on what stays.
  const liked = await sql<{ target_id: string }>`
    delete from learning_likes
    where user_id = ${userId} or target_id = any(${uuids(postIds)})
    returning target_id
  `.execute(trx);
  const likedIds = [...new Set(liked.rows.map((row) => row.target_id))];
  if (likedIds.length > 0) {
    for (const table of [
      "learning_threads",
      "learning_replies",
      "learning_notes",
    ]) {
      await sql`
        update ${sql.table(table)} p set likes_count =
          (select count(*)::int from learning_likes l where l.target_id = p.id)
        where p.id = any(${uuids(likedIds)})
      `.execute(trx);
    }
  }

  await removeMentionsInPosts(trx, userId, username);
  if (postIds.length === 0) return { postIds, fileKeys };

  await sql`delete from learning_mentions where source_id = any(${uuids(postIds)})`.execute(
    trx,
  );
  await sql`delete from learning_reports where target_id = any(${uuids(postIds)})`.execute(
    trx,
  );

  const keptThreads = await ids(
    trx,
    sql`select distinct thread_id as id from learning_replies
      where thread_id = any(${uuids(threads)}) and user_id <> ${userId}`,
  );
  // Every reply of theirs above someone else's, however deep.
  const keptReplies = await ids(
    trx,
    sql`with recursive above as (
        select parent_reply_id as id from learning_replies
        where user_id <> ${userId} and parent_reply_id is not null
          and thread_id in (select thread_id from learning_replies
            where id = any(${uuids(replies)}))
        union
        select r.parent_reply_id from learning_replies r
        join above on above.id = r.id
        where r.parent_reply_id is not null
      )
      select r.id from learning_replies r join above on above.id = r.id
      where r.user_id = ${userId}`,
  );

  // The key is on (id, accepted_answer_id): deleting an accepted answer
  // would try to empty the thread's id with it.
  await sql`
    update learning_threads set accepted_answer_id = null
    where accepted_answer_id = any(${uuids(replies)})
      and accepted_answer_id <> all(${uuids(keptReplies)})
  `.execute(trx);

  if (keptThreads.length > 0) {
    await sql`
      update learning_threads
      set user_id = ${await keeper()}, title = null,
        content = ${REMOVED_TEXT}, plain_text = ${REMOVED_TEXT}
      where id = any(${uuids(keptThreads)})
    `.execute(trx);
  }
  if (keptReplies.length > 0) {
    await sql`
      update learning_replies
      set user_id = ${await keeper()},
        content = ${REMOVED_TEXT}, plain_text = ${REMOVED_TEXT}
      where id = any(${uuids(keptReplies)})
    `.execute(trx);
  }
  const touched = await ids(
    trx,
    sql`delete from learning_replies where user_id = ${userId}
      returning thread_id as id`,
  );
  await sql`delete from learning_threads where user_id = ${userId}`.execute(
    trx,
  );
  if (touched.length > 0) {
    await sql`
      update learning_threads t set replies_count = (
        select count(*)::int from learning_replies r
        where r.thread_id = t.id and r.status = 'active')
      where t.id = any(${uuids(touched)})
    `.execute(trx);
  }
  return { postIds, fileKeys };
}

/** `@name` as a pattern, not followed by more of another name. */
const mentionOf = (name: string) => `@${escaped(name)}(?![[:alnum:]_.-])`;

/** "@maya" in someone else's words would lead to whoever is @maya next. */
async function removeMentionsInPosts(
  trx: DatabaseExecutor,
  userId: string,
  username: string,
): Promise<void> {
  const pattern = mentionOf(username);
  for (const [table, source] of [
    ["learning_threads", "thread"],
    ["learning_replies", "reply"],
    ["learning_notes", "note"],
  ] as const) {
    await sql`
      update ${sql.table(table)} set
        content = regexp_replace(content, ${pattern}, '@deleted-user', 'gi'),
        plain_text = regexp_replace(plain_text, ${pattern}, '@deleted-user', 'gi')
        ${
          table === "learning_notes"
            ? sql`, doc = regexp_replace(doc::text, ${pattern}, '@deleted-user', 'gi')::jsonb`
            : sql``
        }
      where user_id <> ${userId} and id in (
        select source_id from learning_mentions
        where mentioned_user_id = ${userId} and source_type = ${source})
    `.execute(trx);
  }
}

/** Every message they sent: its id, and the link a notice has to it. */
export async function findMessages(
  trx: DatabaseExecutor,
  userId: string,
): Promise<{ id: string; link: string }[]> {
  const result = await sql<{ id: string; link: string }>`
    select id, '/chat/' || room_id || '?seq=' || seq as link
    from chat_messages where sender_id = ${userId}
  `.execute(trx);
  return result.rows;
}

/**
 * Chat: their messages lose their words and files and show as deleted; the
 * others keep theirs. A chat with Veo AI or with the notices is theirs
 * alone and goes. Nobody can write in these chats until this is committed, so
 * it comes last.
 */
export async function eraseChat(
  trx: DatabaseExecutor,
  userId: string,
  names: { username: string; displayName: string },
): Promise<string[]> {
  const ownRooms = await ids(
    trx,
    sql`select r.id from chat_rooms r
      join chat_members me on me.room_id = r.id and me.user_id = ${userId}
      join chat_members peer on peer.room_id = r.id
        and peer.user_id = any(${uuids(assistantAndNoticesIds)})
      where r.kind = 'direct'`,
  );
  // A group's own picture is the group's, whoever gave it.
  await sql`
    update chat_uploads u set owner_id = r.created_by
    from chat_rooms r
    where r.icon_upload_id = u.id and u.owner_id = ${userId}
      and r.created_by is not null and r.created_by <> ${userId}
  `.execute(trx);

  // What others reported or said about them, and their words quoted there.
  await sql`delete from chat_reports where reported_user_id = ${userId}`.execute(
    trx,
  );
  await sql`update chat_reports set details = null where reporter_id = ${userId}`.execute(
    trx,
  );
  await sql`
    update chat_reports r set snapshot = jsonb_set(r.snapshot, '{context}', (
      select coalesce(jsonb_agg(line), '[]'::jsonb)
      from jsonb_array_elements(r.snapshot -> 'context') line
      where not exists (select 1 from chat_messages m
        where m.room_id = r.room_id and m.sender_id = ${userId}
          and m.seq = (line ->> 'seq')::bigint)))
    where jsonb_typeof(r.snapshot -> 'context') = 'array'
      and r.room_id in (select room_id from chat_messages where sender_id = ${userId})
  `.execute(trx);
  await sql`update chat_moderation_log set details = null where target_user_id = ${userId}`.execute(
    trx,
  );

  const reacted = await sql<{ room_id: string; seq: string }>`
    delete from chat_reactions where user_id = ${userId} returning room_id, seq
  `.execute(trx);

  await sql`
    with theirs as (
      select room_id, seq, true as said from chat_messages
        where sender_id = ${userId} and room_id <> all(${uuids(ownRooms)})
      union
      select x.room_id, x.seq, false from unnest(
        ${uuids(reacted.rows.map((row) => row.room_id))},
        ${reacted.rows.map((row) => row.seq)}::bigint[]) as x(room_id, seq)
      union
      select room_id, seq, false from chat_messages
        where mentions @> array[${userId}::uuid]
          and sender_id is distinct from ${userId}
    ), changes as (
      select room_id, seq, bool_or(said) as said from theirs group by 1, 2
    ), rooms as (
      select id from chat_rooms
      where id in (select room_id from changes) order by id for update
    ), bump as (
      update chat_rooms set last_event_seq = last_event_seq + 1
      where id in (select id from rooms) returning id, last_event_seq
    )
    update chat_messages m set
      version_seq = bump.last_event_seq,
      body = case when changes.said then ''
        else regexp_replace(
          regexp_replace(m.body, ${mentionOf(names.displayName)}, '@Deleted user', 'gi'),
          ${mentionOf(names.username)}, '@Deleted user', 'gi') end,
      attachments = case when changes.said then '[]'::jsonb else m.attachments end,
      mentions = case when changes.said then '{}'
        else array_remove(m.mentions, ${userId}::uuid) end,
      reaction_counts = coalesce((
        select jsonb_object_agg(emoji, n) from (
          select emoji, count(*) as n from chat_reactions c
          where c.room_id = m.room_id and c.seq = m.seq group by emoji
        ) counted), '{}'::jsonb),
      sender_id = case when changes.said then null else m.sender_id end,
      client_id = case when changes.said then null else m.client_id end,
      deleted_at = case when changes.said
        then coalesce(m.deleted_at, now()) else m.deleted_at end,
      deleted_reason = case when changes.said then 'purge' else m.deleted_reason end,
      pinned_at = case when changes.said then null else m.pinned_at end,
      pinned_by = case when changes.said then null else m.pinned_by end
    from changes join bump on bump.id = changes.room_id
    where m.room_id = changes.room_id and m.seq = changes.seq
  `.execute(trx);

  // The key of a private chat is both people's ids.
  await sql`
    update chat_rooms set direct_key = 'deleted:' || gen_random_uuid()
    where kind = 'direct' and id in (
      select room_id from chat_members where user_id = ${userId})
  `.execute(trx);

  const fileKeys = await ids(
    trx,
    sql`delete from chat_uploads
      where owner_id = ${userId} or room_id = any(${uuids(ownRooms)})
      returning storage_key as id`,
  );
  await sql`delete from chat_rooms where id = any(${uuids(ownRooms)})`.execute(
    trx,
  );
  return fileKeys;
}

/**
 * Reports to support. One the team answered stays with the team's words and
 * none of the learner's; the rest goes.
 */
export async function eraseSupport(
  trx: DatabaseExecutor,
  userId: string,
  keeper: () => Promise<string>,
): Promise<{ ticketIds: string[]; fileKeys: string[] }> {
  const ticketIds = await ids(
    trx,
    sql`select id from support_tickets where user_id = ${userId} for update`,
  );
  const kept = await ids(
    trx,
    sql`select distinct ticket_id as id from support_messages
      where ticket_id = any(${uuids(ticketIds)})
        and author_id is distinct from ${userId}`,
  );
  const fileKeys = await ids(
    trx,
    sql`delete from support_attachments
      where owner_id = ${userId}
        or (ticket_id = any(${uuids(ticketIds)}) and ticket_id <> all(${uuids(kept)}))
      returning storage_key as id`,
  );
  if (kept.length > 0) {
    await sql`
      update support_messages
      set content = '', plain_text = '', author_id = null,
        deleted_at = coalesce(deleted_at, now())
      where author_id = ${userId}
    `.execute(trx);
    await sql`
      update support_tickets
      set user_id = ${await keeper()}, title = 'Removed', content = '',
        plain_text = '', page_path = null, page_label = null, technical = null,
        contact_allowed = false
      where id = any(${uuids(kept)})
    `.execute(trx);
  }
  await sql`delete from support_tickets where user_id = ${userId}`.execute(trx);
  return { ticketIds, fileKeys };
}

/** A task is the team's; a file of the learner's on it is not. */
export async function eraseTaskFiles(
  trx: DatabaseExecutor,
  userId: string,
  keeper: () => Promise<string>,
): Promise<string[]> {
  const started = await ids(
    trx,
    sql`select id::text from chat_tasks where created_by = ${userId}`,
  );
  if (started.length > 0) {
    await sql`update chat_tasks set created_by = ${await keeper()} where created_by = ${userId}`.execute(
      trx,
    );
  }
  await sql`update chat_tasks set done_by = null where done_by = ${userId}`.execute(
    trx,
  );
  await sql`update chat_tasks set status_changed_by = null where status_changed_by = ${userId}`.execute(
    trx,
  );
  return ids(
    trx,
    sql`delete from task_attachments
      where owner_id = ${userId} returning storage_key as id`,
  );
}

export interface PersonToErase {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  /** Only a confirmed number: an unconfirmed one may be a stranger's. */
  phone: string | null;
}

/** Messages, lists and logs outside the account that name the person. */
export async function eraseContactRecords(
  trx: DatabaseExecutor,
  person: PersonToErase,
): Promise<string[]> {
  const email = person.email?.toLowerCase() ?? null;
  const { id, phone } = person;

  await sql`delete from otp_codes
    where requester_user_id = ${id} or lower(identifier) = ${email}
      or identifier = ${phone}`.execute(trx);
  await sql`delete from team_invitations
    where accepted_user_id = ${id} or lower(email) = ${email}`.execute(trx);
  await sql`delete from email_suppressions where lower(email) = ${email}`.execute(
    trx,
  );
  await sql`delete from marketing_email_optouts where lower(email) = ${email}`.execute(
    trx,
  );
  await sql`delete from marketing_email_recipients
    where user_id = ${id} or lower(email) = ${email}`.execute(trx);
  await sql`delete from marketing_list_people
    where lower(email) = ${email} or phone_no = ${phone}`.execute(trx);

  // A WhatsApp chat is its number: it goes as a whole, our side too.
  const chats = await sql<{ id: string; phone_no: string }>`
    delete from whatsapp_contacts where user_id = ${id} or phone_no = ${phone}
    returning id, phone_no
  `.execute(trx);
  const numbers = [
    ...new Set([
      ...chats.rows.map((row) => row.phone_no),
      ...(phone ? [phone] : []),
    ]),
  ];
  await sql`delete from whatsapp_messages
    where user_id = ${id} or phone_no = any(${texts(numbers)})`.execute(trx);
  await sql`delete from whatsapp_campaign_recipients
    where user_id = ${id} or phone_no = any(${texts(numbers)})`.execute(trx);
  if (numbers.length > 0) {
    // Meta writes a number without the plus.
    await sql`delete from whatsapp_webhook_events
      where payload::text like any(${texts(
        numbers.map((number) => `%${number.replace(/\D/gu, "")}%`),
      )})`.execute(trx);
  }

  // Tables that hold an id without a foreign key.
  await sql`delete from outgoing_webhook_events where user_id = ${id}`.execute(
    trx,
  );
  await sql`delete from learner_codes where learner_id = ${id} or staff_id = ${id}`.execute(
    trx,
  );
  await sql`delete from veo_ai_drafts where user_id = ${id}`.execute(trx);
  // Theirs, and what an AI was about to do to them for staff.
  await sql`delete from pending_actions
    where user_id = ${id} or position(${id}::text in input::text) > 0
      or input::text ~* ${`"${escaped(person.username)}"`}`.execute(trx);
  await sql`update ai_usage set subject_id = null where subject_id::text = ${id}`.execute(
    trx,
  );
  await sql`delete from site_visits where user_id = ${id}`.execute(trx);
  await sql`delete from rate_limit_counters where position(${id} in key) > 0`.execute(
    trx,
  );
  await sql`
    update learning_audit_logs set details = null, ip_address = null
    where actor_user_id = ${id} or target_id::text = ${id}
  `.execute(trx);
  return chats.rows.map((row) => row.id);
}

/**
 * Events and notices others got about this person ("Maya replied to you").
 * Found by what they point at; where only the name is there, the name goes.
 */
export async function eraseNotices(
  trx: DatabaseExecutor,
  person: PersonToErase,
  pointsAt: { ids: string[]; chatLinks: string[] },
): Promise<void> {
  const { ids: sources, chatLinks } = pointsAt;
  // Each way of finding them by itself: one condition for all of them would
  // be tried on every row, and take minutes for someone who wrote a lot.
  const pointing = async (field: string, words: readonly string[]) =>
    words.length === 0
      ? []
      : ids(
          trx,
          sql`select o.id from outbox_events o
            join unnest(${texts(words)}) as wanted(word)
              on wanted.word = o.payload ->> ${sql.lit(field)}`,
        );
  const events = [
    ...(await ids(
      trx,
      sql`select id from outbox_events
        where payload ->> 'recipientUserId' = ${person.id}
          or payload ->> 'userId' = ${person.id}
          or payload ->> 'senderId' = ${person.id}`,
    )),
    ...(await pointing("ticketId", sources)),
    ...(await pointing("chatId", sources)),
    ...(await pointing("deepLink", chatLinks)),
    ...(await ids(
      trx,
      sql`select o.id from outbox_events o
        cross join lateral unnest(string_to_array(o.dedupe_key, ':')) part
        join unnest(${texts([person.id, ...sources])}) as wanted(word)
          on wanted.word = part`,
    )),
  ];
  await sql`delete from outbox_events where id = any(${uuids(events)})`.execute(
    trx,
  );
  const notices = [
    ...(await ids(
      trx,
      sql`select id from notifications
        where source_event_id = any(${uuids(events)})`,
    )),
    ...(await ids(
      trx,
      sql`select n.id from notifications n
        join unnest(${texts(chatLinks)}) as link(path)
          on link.path = n.deep_link`,
    )),
    ...(await ids(
      trx,
      sql`select n.id from notifications n
        cross join lateral regexp_matches(n.deep_link,
          '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'g') part
        join unnest(${texts(sources)}) as wanted(id) on wanted.id = part[1]`,
    )),
  ];
  await sql`delete from notifications where id = any(${uuids(notices)})`.execute(
    trx,
  );
  await sql`
    delete from push_deliveries p using unnest(${texts(sources)}) as wanted(id)
    where p.dedupe_key like 'chat:%'
      and split_part(p.dedupe_key, ':', 2) = wanted.id
  `.execute(trx);
  // "A learner was muted": the notice stays, their name does not.
  const name = `(?<![[:alnum:]])${escaped(person.displayName)}(?![[:alnum:]])`;
  await sql`
    update notifications set
      title = regexp_replace(title, ${name}, 'Deleted user', 'g'),
      body = regexp_replace(body, ${name}, 'Deleted user', 'g')
    where deep_link = '/admin/chat/restrictions'
      and (title ~ ${name} or body ~ ${name})
  `.execute(trx);
}

export async function eraseCertificatesAndEnrollments(
  trx: DatabaseExecutor,
  userId: string,
): Promise<void> {
  await sql`delete from certificates where user_id = ${userId}`.execute(trx);
  await sql`delete from enrollments where user_id = ${userId}`.execute(trx);
}

/** The account itself. What still points at it goes with it. */
export async function deleteUserRow(
  trx: DatabaseExecutor,
  userId: string,
): Promise<void> {
  await trx.deleteFrom("users").where("id", "=", userId).execute();
}
