import type { DatabaseExecutor, Json } from "@veolms/database";
import { sql, type RawBuilder } from "kysely";

import { invoicePdfKey } from "../commerce/invoices/invoice.repository.ts";
import {
  methodWithoutPerson,
  withoutPerson,
} from "../commerce/webhooks/webhook-person.ts";
import { keepMarketingNo } from "../marketing/marketing-optout-markers.ts";
import { markdownToPlainText } from "../support/support.text.ts";
import {
  keepWhatsAppStop,
  settleWaitingChoices,
  withoutWhatsAppNumber,
} from "../whatsapp/index.ts";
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

/**
 * Holds their orders: a refund or payment being written down is waited for
 * and then seen, and a later one finds the orders without the person.
 */
export async function lockOrders(
  trx: DatabaseExecutor,
  userId: string,
): Promise<void> {
  await sql`select id from orders where user_id = ${userId}
    order by id for update`.execute(trx);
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

  await sql`
    update payments set payment_method = ${methodWithoutPerson}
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
  // An EMI plan is written with its first order, so it moves with the orders.
  await sql`update emi_plans set user_id = ${keeperId} where user_id = ${userId}`.execute(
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
  // Of every paid order: one may be on its way to storage at this moment.
  const paid = await sql<{ id: string; key: string | null }>`
    select id, invoice_pdf_key as key from orders
    where user_id = ${userId}
      and (paid_at is not null or invoice_pdf_key is not null)
  `.execute(trx);
  return paid.rows.map((order) => order.key ?? invoicePdfKey(order.id));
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

/** `@name` as a pattern: "@maya." ends a sentence, "@maya.k" is another. */
const mentionOf = (name: string) =>
  `@${escaped(name)}(?![[:alnum:]_]|[.-][[:alnum:]_])`;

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

/** Their own chats with Veo: notices to the team point at the chat. */
export const veoChats = (trx: DatabaseExecutor, userId: string) =>
  ids(
    trx,
    sql`select room_id as id from veo_agent_conversations
      where user_id = ${userId}`,
  );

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
  keeper: () => Promise<string>,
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
  const pictures = await ids(
    trx,
    sql`select u.id from chat_uploads u
      join chat_rooms r on r.icon_upload_id = u.id
      where u.owner_id = ${userId}`,
  );
  if (pictures.length > 0) {
    await sql`
      update chat_uploads u set
        owner_id = coalesce(nullif(r.created_by, ${userId}), ${await keeper()})
      from chat_rooms r
      where r.icon_upload_id = u.id and u.id = any(${uuids(pictures)})
    `.execute(trx);
  }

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

  // What others are still to send (`/schedule`) names them no more either. The
  // chats are held first, as a send does: one going out right now is among
  // the messages below, and one a server has taken but not sent is taken back.
  // Those of the messages below too, in one order: two deletions at once never
  // wait for each other.
  await sql`
    select id from chat_rooms where id in (
      select room_id from chat_scheduled_messages
        where mentions @> array[${userId}::uuid] and sender_id <> ${userId}
      union
      select room_id from chat_messages
        where sender_id = ${userId} or mentions @> array[${userId}::uuid]
      union
      select unnest(${uuids(reacted.rows.map((row) => row.room_id))})
    ) order by id for update
  `.execute(trx);
  await sql`
    update chat_scheduled_messages set
      body = regexp_replace(
        regexp_replace(body, ${mentionOf(names.displayName)}, '@Deleted user', 'gi'),
        ${mentionOf(names.username)}, '@Deleted user', 'gi'),
      mentions = array_remove(mentions, ${userId}::uuid),
      claim_token = null,
      claimed_until = null,
      updated_at = now()
    where mentions @> array[${userId}::uuid] and sender_id <> ${userId}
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
  // Veo's examples were made of what they reported.
  await sql`delete from veo_agent_corrections
    where ticket_id = any(${uuids(ticketIds)})`.execute(trx);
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

const REMOVED_TITLE = "From a removed message";

/**
 * A task made from the learner's chat message starts as a copy of it. What
 * is still the copy goes; a title or text the team wrote itself stays.
 * Returns the links to those tasks: notices about them carry the title.
 */
export async function eraseWordsInTasks(
  trx: DatabaseExecutor,
  userId: string,
): Promise<string[]> {
  const copies = await sql<{
    id: string;
    title: string;
    description: string;
    body: string;
    changed: boolean;
    made_as: string;
    rewritten: boolean;
  }>`
    select t.id::text, t.title, t.description, m.body,
      (m.edited_at > t.created_at or m.body = '') as changed,
      coalesce((select e.to_value from task_events e
        where e.task_id = t.id and e.kind = 'created'
        order by e.id limit 1), '') as made_as,
      exists (select 1 from task_events e
        where e.task_id = t.id and e.kind = 'description') as rewritten
    from chat_messages m
    join tasks t on t.source_room_id = m.room_id
      and t.source_message_seq = m.seq
    where m.sender_id = ${userId}
  `.execute(trx);
  const links: string[] = [];
  for (const task of copies.rows) {
    const body = task.body.trim();
    const plain = markdownToPlainText(body).replace(/\s+/gu, " ");
    // The message changed since: what the task was made from is not known, so
    // the title and text go, unless the message's first words, which gave the
    // task its first title, are no longer in them: then the team wrote its own.
    const firstWords = task.made_as.replace(/…$/u, "").trim();
    const isTheTeams = (words: string) =>
      firstWords !== "" &&
      !markdownToPlainText(words).replace(/\s+/gu, " ").includes(firstWords);
    const isCopy = (words: string) =>
      task.changed || plain.includes(words.replace(/…$/u, "").trim());
    const description = task.changed
      ? task.rewritten && isTheTeams(task.description)
        ? task.description
        : ""
      : task.description.trim() === body
        ? ""
        : // A few letters could be anywhere in the team's own words.
          body.length >= 20
          ? task.description.replaceAll(body, "").trim()
          : task.description;
    const title =
      isCopy(task.title) && !(task.changed && isTheTeams(task.title))
        ? REMOVED_TITLE
        : task.title;
    await sql`
      update tasks set title = ${title}, description = ${description},
        plain_text = ${markdownToPlainText(description)}
      where id = ${task.id}::bigint
    `.execute(trx);
    const events = await sql<{
      id: string;
      from_value: string | null;
      to_value: string | null;
    }>`
      select id::text, from_value, to_value from task_events
      where task_id = ${task.id}::bigint and kind in ('created', 'title')
    `.execute(trx);
    for (const event of events.rows) {
      const kept = (words: string | null) =>
        words && isCopy(words) ? REMOVED_TITLE : words;
      await sql`
        update task_events set from_value = ${kept(event.from_value)},
          to_value = ${kept(event.to_value)}
        where id = ${event.id}::bigint
      `.execute(trx);
    }
    links.push(`/tasks/${task.id}`);
  }
  // The tasks kept in chats, from before they had a page of their own.
  await sql`
    update chat_tasks t set title = ${REMOVED_TITLE}
    from chat_messages m
    where m.room_id = t.room_id and m.seq = t.message_seq
      and m.sender_id = ${userId}
  `.execute(trx);
  return links;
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

/**
 * Whether an AI action is about this person: `@name`, or the name alone in a
 * field for a person. A name can be a common word ("title", "active").
 */
function namesPerson(value: unknown, username: string, field = ""): boolean {
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    return (
      text === `@${username}` ||
      (text === username &&
        /user|student|learner|person|people|member|recipient/iu.test(field))
    );
  }
  if (Array.isArray(value))
    return value.some((item) => namesPerson(item, username, field));
  if (value === null || typeof value !== "object") return false;
  return Object.entries(value).some(([key, item]) =>
    namesPerson(item, username, key),
  );
}

/** One delivery can carry several people's messages: only theirs go. */
async function eraseFromWhatsAppDeliveries(
  trx: DatabaseExecutor,
  phone: string,
): Promise<void> {
  // Meta writes a number without the plus.
  const found = await sql<{ id: string; payload: unknown; waiting: boolean }>`
    select id::text, payload, processed_at is null as waiting
    from whatsapp_webhook_events
    where payload::text like ${`%${phone.replace(/\D/gu, "")}%`}
    order by received_at
    for update
  `.execute(trx);
  // A stop that was not processed yet would go with them.
  await settleWaitingChoices(
    trx,
    found.rows.flatMap((row) => (row.waiting ? [row.payload] : [])),
    phone,
  );
  for (const { id, payload } of found.rows) {
    const rest = withoutWhatsAppNumber(payload, phone);
    await (
      rest === null
        ? sql`delete from whatsapp_webhook_events where id::text = ${id}`
        : sql`update whatsapp_webhook_events
            set payload = ${JSON.stringify(rest)}::jsonb where id::text = ${id}`
    ).execute(trx);
  }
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
  if (email) await keepMarketingNo(trx, { id, email });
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

  // First, as the worker may be turning one of these into messages just now.
  if (phone) {
    await eraseFromWhatsAppDeliveries(trx, phone);
    await keepWhatsAppStop(trx, phone);
  }
  // A WhatsApp chat is its number: it goes as a whole, our side too. Only by
  // the confirmed number: a contact can still point at this account after the
  // number went to someone else, whose chat and "no offers" must stay.
  const chats = await sql<{ id: string }>`
    delete from whatsapp_contacts where phone_no = ${phone}
    returning id
  `.execute(trx);
  await sql`update whatsapp_contacts set user_id = null, profile_name = null
    where user_id = ${id}`.execute(trx);
  await sql`delete from whatsapp_messages
    where user_id = ${id} or phone_no = ${phone}`.execute(trx);
  await sql`delete from whatsapp_campaign_recipients
    where user_id = ${id} or phone_no = ${phone}`.execute(trx);

  // Tables that hold an id without a foreign key.
  await sql`delete from outgoing_webhook_events where user_id = ${id}`.execute(
    trx,
  );
  await sql`delete from learner_codes where learner_id = ${id} or staff_id = ${id}`.execute(
    trx,
  );
  await sql`delete from veo_ai_drafts where user_id = ${id}`.execute(trx);
  // Theirs, and what an AI was about to do to them for staff.
  const asked = await sql<{ id: string; input: unknown }>`
    select id, input from pending_actions
    where user_id <> ${id} and position(${person.username.toLowerCase()} in lower(input::text)) > 0
  `.execute(trx);
  const about = asked.rows
    .filter((row) => namesPerson(row.input, person.username.toLowerCase()))
    .map((row) => row.id);
  await sql`delete from pending_actions
    where user_id = ${id} or position(${id}::text in input::text) > 0
      or id = any(${uuids(about)})`.execute(trx);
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
  pointsAt: { ids: string[]; links: string[] },
): Promise<void> {
  const { ids: sources, links } = pointsAt;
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
    ...(await pointing("deepLink", links)),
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
        join unnest(${texts(links)}) as link(path)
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
  // "Maya (maya@…) unsubscribed", to the team. The event it came from is gone
  // after a month, the notice is not.
  await sql`
    delete from notifications
    where deep_link = ${`/students/${encodeURIComponent(person.username)}`}
      or (type = 'email.unsubscribed'
        and position(${`(${person.email ?? ""})`} in body) > 0)
  `.execute(trx);
  await sql`
    update outbox_events
    set payload = jsonb_set(payload, '{targetName}', '"Deleted user"')
    where event_type = 'chat.platform_restriction'
      and payload ->> 'targetName' = ${person.displayName.slice(0, 255)}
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
  // The same words, waiting to be pushed to a phone.
  await sql`
    update push_deliveries p set payload = p.payload || jsonb_build_object(
      'title', regexp_replace(p.payload ->> 'title', ${name}, 'Deleted user', 'g'),
      'body', regexp_replace(p.payload ->> 'body', ${name}, 'Deleted user', 'g'))
    from notifications n
    where n.id = p.notification_id
      and n.deep_link = '/admin/chat/restrictions'
      and (p.payload ->> 'title' ~ ${name} or p.payload ->> 'body' ~ ${name})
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
