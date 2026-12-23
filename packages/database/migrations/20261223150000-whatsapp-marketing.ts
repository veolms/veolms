import { sql, type Kysely } from "kysely";

/**
 * WhatsApp marketing: message templates (approved by Meta), campaigns that
 * send one to an audience, a row per person, and the files templates show
 * in their header.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  // Counted before every campaign send, against Meta's daily limit.
  await sql`
    create index if not exists idx_whatsapp_messages_outgoing_recent
      on whatsapp_messages (created_at)
      where direction = 'outgoing'
  `.execute(database);

  await sql`
    create table if not exists whatsapp_templates (
      id uuid primary key default gen_random_uuid(),
      meta_template_id text unique,
      name text not null,
      language text not null,
      category text not null
        check (category in ('marketing', 'utility', 'authentication')),
      kind text not null
        check (kind in ('standard', 'limited_time_offer', 'carousel', 'one_time_passcode')),
      draft jsonb,
      components jsonb not null default '[]'::jsonb,
      status text not null default 'draft'
        check (status in ('draft', 'pending', 'approved', 'rejected', 'paused',
          'disabled', 'in_appeal', 'archived', 'locked', 'limit_exceeded',
          'pending_deletion')),
      quality text not null default 'unknown'
        check (quality in ('unknown', 'green', 'yellow', 'red')),
      rejection_reason text,
      status_detail text,
      header_media_url text,
      submitted_at timestamptz,
      edited_at timestamptz[] not null default '{}',
      last_synced_at timestamptz,
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp,
      deleted_at timestamptz
    )
  `.execute(database);
  await sql`
    create unique index if not exists uq_whatsapp_templates_name_language
      on whatsapp_templates (name, language)
      where deleted_at is null and name <> ''
  `.execute(database);
  await sql`
    create index if not exists idx_whatsapp_templates_updated
      on whatsapp_templates (updated_at desc, id desc)
      where deleted_at is null
  `.execute(database);

  await sql`
    create table if not exists whatsapp_campaigns (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      template_id uuid not null references whatsapp_templates(id),
      variables jsonb not null,
      audience jsonb not null,
      status text not null default 'draft'
        check (status in ('draft', 'scheduled', 'sending', 'paused', 'sent', 'cancelled')),
      pause_reason text,
      scheduled_at timestamptz,
      started_at timestamptz,
      finished_at timestamptz,
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp,
      deleted_at timestamptz
    )
  `.execute(database);
  await sql`
    create index if not exists idx_whatsapp_campaigns_created
      on whatsapp_campaigns (created_at desc, id desc)
      where deleted_at is null
  `.execute(database);
  await sql`
    create index if not exists idx_whatsapp_campaigns_active
      on whatsapp_campaigns (status, scheduled_at)
      where status in ('scheduled', 'sending') and deleted_at is null
  `.execute(database);

  await sql`
    create table if not exists whatsapp_campaign_recipients (
      id uuid primary key default gen_random_uuid(),
      campaign_id uuid not null
        references whatsapp_campaigns(id) on delete cascade,
      user_id uuid references users(id) on delete set null,
      phone_no text not null,
      status text not null default 'pending'
        check (status in ('pending', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped')),
      wa_message_id text unique,
      due_at timestamptz not null default current_timestamp,
      locked_until timestamptz,
      attempt_count integer not null default 0,
      sent_at timestamptz,
      delivered_at timestamptz,
      read_at timestamptz,
      replied_at timestamptz,
      stopped_at timestamptz,
      error_code text,
      last_error text,
      unique (campaign_id, user_id),
      unique (campaign_id, phone_no)
    )
  `.execute(database);
  await sql`
    create index if not exists idx_whatsapp_campaign_recipients_due
      on whatsapp_campaign_recipients (due_at)
      where status = 'pending'
  `.execute(database);
  await sql`
    create index if not exists idx_whatsapp_campaign_recipients_phone
      on whatsapp_campaign_recipients (phone_no, sent_at desc)
  `.execute(database);
  await sql`
    create index if not exists idx_whatsapp_campaign_recipients_unclear
      on whatsapp_campaign_recipients (locked_until)
      where locked_until is not null
  `.execute(database);

  await sql`
    create table if not exists whatsapp_template_media (
      id uuid primary key default gen_random_uuid(),
      kind text not null check (kind in ('image', 'video', 'document')),
      content_type text not null,
      size bigint not null,
      file_name text not null,
      storage_key text not null,
      url text,
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default current_timestamp,
      completed_at timestamptz
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists whatsapp_template_media`.execute(database);
  await sql`drop table if exists whatsapp_campaign_recipients`.execute(
    database,
  );
  await sql`drop table if exists whatsapp_campaigns`.execute(database);
  await sql`drop table if exists whatsapp_templates`.execute(database);
  await sql`drop index if exists idx_whatsapp_messages_outgoing_recent`.execute(
    database,
  );
}
