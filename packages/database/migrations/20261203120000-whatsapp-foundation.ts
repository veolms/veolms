import { sql, type Kysely } from "kysely";

/**
 * The base for WhatsApp (Meta Cloud API): verification codes now, and later
 * receipts, reminders, marketing, automations and replies.
 *
 * - `whatsapp_messages`: every message sent or received, with Meta's message
 *   ID and its latest delivery state. A verification code's text is never
 *   kept here: only that one was sent.
 * - `whatsapp_webhook_events`: Meta's deliveries as they arrived, processed
 *   in the background; kept 30 days.
 * - `whatsapp_contacts`: one row per number: marketing opt-in/opt-out and
 *   when the person last wrote (the 24-hour reply window).
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists whatsapp_messages (
      id uuid primary key default gen_random_uuid(),
      wa_message_id text unique,
      direction text not null
        check (direction in ('outgoing', 'incoming')),
      phone_no text not null,
      user_id uuid references users(id) on delete set null,
      kind text not null
        check (kind in ('otp', 'utility', 'marketing', 'service')),
      purpose text,
      template_name text,
      body text,
      status text not null
        check (status in ('accepted', 'sent', 'delivered', 'read', 'failed', 'received')),
      error_code text,
      error_meta_code integer,
      error_message text,
      status_at timestamptz,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp
    )
  `.execute(database);
  await sql`
    create index if not exists idx_whatsapp_messages_user
      on whatsapp_messages (user_id, created_at desc)
      where user_id is not null
  `.execute(database);
  await sql`
    create index if not exists idx_whatsapp_messages_phone
      on whatsapp_messages (phone_no, created_at desc)
  `.execute(database);

  await sql`
    create table if not exists whatsapp_webhook_events (
      id uuid primary key default gen_random_uuid(),
      payload jsonb not null,
      received_at timestamptz not null default current_timestamp,
      processed_at timestamptz,
      attempts integer not null default 0,
      last_error text
    )
  `.execute(database);
  await sql`
    create index if not exists idx_whatsapp_webhook_events_pending
      on whatsapp_webhook_events (received_at)
      where processed_at is null
  `.execute(database);
  await sql`
    create index if not exists idx_whatsapp_webhook_events_received
      on whatsapp_webhook_events (received_at)
  `.execute(database);

  await sql`
    create table if not exists whatsapp_contacts (
      phone_no text primary key,
      user_id uuid references users(id) on delete set null,
      profile_name text,
      marketing_opted_in_at timestamptz,
      marketing_opted_out_at timestamptz,
      last_incoming_at timestamptz,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp
    )
  `.execute(database);
  await sql`
    create index if not exists idx_whatsapp_contacts_user
      on whatsapp_contacts (user_id)
      where user_id is not null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists whatsapp_contacts`.execute(database);
  await sql`drop table if exists whatsapp_webhook_events`.execute(database);
  await sql`drop table if exists whatsapp_messages`.execute(database);
}
