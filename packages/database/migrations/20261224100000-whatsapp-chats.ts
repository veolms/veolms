import { sql, type Kysely } from "kysely";

/**
 * WhatsApp conversations in Chat: staff answer the people who write to the
 * academy's number.
 *
 * - `whatsapp.answer` for admins: who sees those conversations.
 * - `whatsapp_messages`: what kind each one is, its file, the staff member
 *   who wrote it and their own id for it (so it is sent once), and `pending`
 *   while it is on its way.
 * - `whatsapp_contacts`: an id for addresses (never the number), and what
 *   the inbox is ordered and badged by. A chat is listed once something was
 *   said in it (`last_message_at`); those from before start as read.
 */
const permission = {
  key: "whatsapp.answer",
  id: "00000000-0000-4000-b000-000000000097",
} as const;

const statuses = (values: readonly string[]) =>
  sql`check (status in (${sql.join(values.map((value) => sql.lit(value)))}))`;
const BEFORE = ["accepted", "sent", "delivered", "read", "failed", "received"];

export async function up(database: Kysely<unknown>): Promise<void> {
  // The number may be taken already: the permission then takes a free one.
  // Everything finds it by key.
  await sql`
    insert into permissions (id, permission_key, domain, description)
    select
      case
        when exists (select 1 from permissions where id = ${permission.id}::uuid)
          then gen_random_uuid()
        else ${permission.id}::uuid
      end,
      ${permission.key},
      'whatsapp',
      ${`Permission to perform ${permission.key}`}
    on conflict (permission_key) do nothing
  `.execute(database);
  await sql`
    insert into role_permissions (role_id, permission_id, effect)
    select roles.id, permissions.id, 'allow'
    from roles
    join permissions on permissions.permission_key = ${permission.key}
    where roles.name = 'admin'
    on conflict (role_id, permission_id) do update set effect = 'allow'
  `.execute(database);

  await sql`
    alter table whatsapp_messages
      add column message_type text not null default 'text',
      add column media jsonb,
      add column sent_by uuid references users (id) on delete set null,
      add column client_id uuid unique,
      drop constraint whatsapp_messages_status_check,
      add constraint whatsapp_messages_status_check
        ${statuses([...BEFORE, "pending"])}
  `.execute(database);
  // Words and files of the older ones were not kept.
  await sql`
    update whatsapp_messages set message_type = 'unsupported'
    where direction = 'incoming' and body is null
  `.execute(database);
  await sql`
    update whatsapp_messages set message_type = 'template'
    where direction = 'outgoing' and kind <> 'otp' and template_name is not null
  `.execute(database);
  await sql`
    create index idx_whatsapp_messages_chat
      on whatsapp_messages (phone_no, created_at desc, id desc)
      where kind <> 'otp'
  `.execute(database);

  await sql`
    alter table whatsapp_contacts
      add column id uuid not null default gen_random_uuid() unique,
      add column last_message_at timestamptz,
      add column unread_count integer not null default 0,
      add column needs_reply boolean not null default false
  `.execute(database);
  // Owed an answer: the newest message is theirs, and not a STOP or START.
  await sql`
    update whatsapp_contacts c set needs_reply = true
    where (
      select m.direction = 'incoming' and m.body is not null
        and lower(btrim(m.body, ' .!')) not in (
          'stop', 'stop all', 'stop promotions', 'unsubscribe', 'opt out',
          'optout', 'cancel', 'start', 'subscribe', 'opt in', 'optin'
        )
      from whatsapp_messages m
      where m.phone_no = c.phone_no and m.kind <> 'otp'
      order by m.created_at desc, m.id desc
      limit 1
    )
  `.execute(database);
  // Whole milliseconds, so a list's cursor finds its place again.
  await sql`
    update whatsapp_contacts
    set last_message_at = date_trunc('milliseconds', last_incoming_at)
    where last_incoming_at is not null
  `.execute(database);
  await sql`
    create index idx_whatsapp_contacts_inbox
      on whatsapp_contacts (last_message_at desc, id desc)
      where last_message_at is not null
  `.execute(database);
  await sql`
    create index idx_whatsapp_contacts_unread
      on whatsapp_contacts (last_message_at desc, id desc)
      where unread_count > 0
  `.execute(database);
  await sql`
    create index idx_whatsapp_contacts_unanswered
      on whatsapp_contacts (last_message_at desc, id desc)
      where needs_reply
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table whatsapp_contacts
      drop column id,
      drop column last_message_at,
      drop column unread_count,
      drop column needs_reply
  `.execute(database);
  await sql`drop index if exists idx_whatsapp_messages_chat`.execute(database);
  await sql`
    update whatsapp_messages set status = 'failed' where status = 'pending'
  `.execute(database);
  await sql`
    alter table whatsapp_messages
      drop column message_type,
      drop column media,
      drop column sent_by,
      drop column client_id,
      drop constraint whatsapp_messages_status_check,
      add constraint whatsapp_messages_status_check ${statuses(BEFORE)}
  `.execute(database);
  await sql`
    delete from permissions where permission_key = ${permission.key}
  `.execute(database);
}
