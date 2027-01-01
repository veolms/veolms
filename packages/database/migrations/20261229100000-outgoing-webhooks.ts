import { sql, type Kysely } from "kysely";

/**
 * Outgoing webhooks (docs/webhooks-architecture.md): messages to Zapier,
 * Pabbly Connect, Make, n8n or a creator's own server.
 *
 * `outgoing_webhook_events` is written in the transaction of a sign-up, a
 * payment or a change of access: no foreign keys, which would take locks on
 * the learner's and the course's rows. (`webhook_events` is something else:
 * what the payment gateway sends to us.)
 *
 * `course_completions` keeps who finished which course, for good, so that
 * `course.completed` is sent once ever. `course_completion_fill` is how far
 * the one-time fill with the courses finished before got (background-jobs).
 */
const permission = {
  key: "webhook.manage",
  id: "00000000-0000-4000-b000-000000000098",
} as const;

export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table outgoing_webhook_endpoints (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      -- Null once deleted. An address can work like a password.
      address_encrypted text,
      host text not null,
      event_types text[] not null,
      send_contact_details boolean not null default true,
      state text not null default 'on' check (state in ('on', 'off', 'held')),
      hold_reason text
        check (hold_reason in ('failing', 'gone', 'secret_unreadable')),
      held_at timestamptz,
      secret_encrypted text,
      previous_secret_encrypted text,
      previous_secret_ends_at timestamptz,
      failing_since timestamptz,
      failures_in_a_row integer not null default 0,
      last_success_at timestamptz,
      rest_step smallint not null default 0,
      resting_until timestamptz,
      claimed_at timestamptz,
      rate_window_started_at timestamptz,
      rate_window_count integer not null default 0,
      created_by uuid references users (id) on delete set null,
      updated_by uuid references users (id) on delete set null,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp,
      deleted_at timestamptz
    )
  `.execute(database);

  await sql`
    create table outgoing_webhook_events (
      id uuid primary key default gen_random_uuid(),
      event_type text not null,
      event_version smallint not null default 1,
      dedupe_key text not null unique,
      -- The webhooks that wanted it at the moment it happened.
      endpoint_ids uuid[] not null,
      user_id uuid,
      course_id uuid,
      facts jsonb not null,
      -- Exactly what is sent. Text: jsonb would reorder it.
      body text,
      body_without_contacts text,
      occurred_at timestamptz not null default current_timestamp,
      prepare_tries smallint not null default 0,
      prepared_at timestamptz,
      prepare_failed_at timestamptz
    ) with (
      autovacuum_vacuum_scale_factor = 0.02,
      autovacuum_vacuum_threshold = 500
    )
  `.execute(database);
  await sql`
    create index outgoing_webhook_events_unprepared_idx
      on outgoing_webhook_events (occurred_at)
      where prepared_at is null and prepare_failed_at is null
  `.execute(database);
  await sql`
    create index outgoing_webhook_events_cleanup_idx
      on outgoing_webhook_events (occurred_at)
  `.execute(database);

  await sql`
    create table outgoing_webhook_deliveries (
      id uuid primary key default gen_random_uuid(),
      event_id uuid not null
        references outgoing_webhook_events (id) on delete cascade,
      endpoint_id uuid not null
        references outgoing_webhook_endpoints (id) on delete cascade,
      event_type text not null,
      reason text not null default 'event'
        check (reason in ('event', 'resend', 'test')),
      status text not null default 'waiting' check (
        status in ('waiting', 'sending', 'delivered', 'failed', 'cancelled')
      ),
      -- Failed tries that count; those of a resting webhook do not.
      tries smallint not null default 0,
      next_try_at timestamptz not null default current_timestamp,
      last_tried_at timestamptz,
      lease_until timestamptz,
      lease_token uuid,
      created_at timestamptz not null default current_timestamp,
      finished_at timestamptz
    ) with (
      fillfactor = 85,
      autovacuum_vacuum_scale_factor = 0.02,
      autovacuum_vacuum_threshold = 500
    )
  `.execute(database);
  await sql`
    create unique index outgoing_webhook_deliveries_event_key
      on outgoing_webhook_deliveries (event_id, endpoint_id)
      where reason = 'event'
  `.execute(database);
  // Pressing "Send again" twice queues one.
  await sql`
    create unique index outgoing_webhook_deliveries_resend_key
      on outgoing_webhook_deliveries (event_id, endpoint_id)
      where reason = 'resend' and status in ('waiting', 'sending')
  `.execute(database);
  await sql`
    create index outgoing_webhook_deliveries_event_idx
      on outgoing_webhook_deliveries (event_id)
  `.execute(database);
  await sql`
    create index outgoing_webhook_deliveries_due_idx
      on outgoing_webhook_deliveries (endpoint_id, next_try_at)
      where status = 'waiting'
  `.execute(database);
  await sql`
    create index outgoing_webhook_deliveries_trial_idx
      on outgoing_webhook_deliveries (endpoint_id, last_tried_at nulls first, next_try_at)
      where status = 'waiting'
  `.execute(database);
  await sql`
    create index outgoing_webhook_deliveries_sending_idx
      on outgoing_webhook_deliveries (endpoint_id, lease_until)
      where status = 'sending'
  `.execute(database);
  await sql`
    create index outgoing_webhook_deliveries_failed_idx
      on outgoing_webhook_deliveries (endpoint_id, created_at)
      where status = 'failed'
  `.execute(database);
  await sql`
    create index outgoing_webhook_deliveries_log_idx
      on outgoing_webhook_deliveries (endpoint_id, created_at desc, id desc)
  `.execute(database);

  await sql`
    create table outgoing_webhook_attempts (
      id uuid primary key default gen_random_uuid(),
      delivery_id uuid not null
        references outgoing_webhook_deliveries (id) on delete cascade,
      started_at timestamptz not null,
      duration_ms integer not null,
      response_status integer,
      failure text,
      response_text text,
      sent_contact_details boolean not null
    )
  `.execute(database);
  await sql`
    create index outgoing_webhook_attempts_delivery_idx
      on outgoing_webhook_attempts (delivery_id, started_at)
  `.execute(database);

  await sql`
    create table course_completions (
      user_id uuid not null references users (id) on delete cascade,
      course_id uuid not null references courses (id) on delete cascade,
      completed_at timestamptz not null default current_timestamp,
      primary key (user_id, course_id)
    )
  `.execute(database);
  await sql`
    create index course_completions_course_idx
      on course_completions (course_id)
  `.execute(database);
  await sql`
    create table course_completion_fill (
      id boolean primary key default true check (id),
      starts_at timestamptz not null,
      last_user_id uuid,
      finished_at timestamptz
    )
  `.execute(database);
  // Late enough that no process from before this update still handles
  // finished lessons. A site nobody learned on yet has nothing to fill.
  await sql`
    insert into course_completion_fill (starts_at, finished_at)
    select now() + interval '15 minutes',
      case when not exists (select 1 from learning_progress) then now() end
  `.execute(database);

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
      'webhook',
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
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    delete from permissions where permission_key = ${permission.key}
  `.execute(database);
  await sql`drop table course_completion_fill`.execute(database);
  await sql`drop table course_completions`.execute(database);
  await sql`drop table outgoing_webhook_attempts`.execute(database);
  await sql`drop table outgoing_webhook_deliveries`.execute(database);
  await sql`drop table outgoing_webhook_events`.execute(database);
  await sql`drop table outgoing_webhook_endpoints`.execute(database);
}
