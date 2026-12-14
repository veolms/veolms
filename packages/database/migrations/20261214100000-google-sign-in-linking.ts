import type { Kysely } from "kysely";
import { sql } from "kysely";

/**
 * Per-academy Google sign-in: one Google account per user, the challenge a
 * sign-in must pass before an existing account is linked, an audit trail of
 * those events, and the method a session was started with.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  // 1. The code purpose used to confirm a link.
  await sql`
    alter table otp_codes
      drop constraint if exists otp_codes_purpose_valid
  `.execute(database);

  await sql`
    alter table otp_codes
      add constraint otp_codes_purpose_valid
      check (
        purpose in (
          'login',
          'registration',
          'email_verification',
          'phone_verification',
          'contact_change',
          'active_sessions_verification',
          'oauth_link'
        )
      )
  `.execute(database);

  // 2. One link per (user, provider). Older rows beyond the most recently
  // used one are kept aside, not lost, so the unique index can be built.
  await sql`
    create table oauth_accounts_archived (
      id uuid primary key,
      user_id uuid not null,
      provider text not null,
      provider_user_id text not null,
      created_at timestamptz not null,
      updated_at timestamptz not null,
      archived_at timestamptz not null default current_timestamp
    )
  `.execute(database);

  await sql`
    with ranked as (
      select
        id,
        row_number() over (
          partition by user_id, provider
          order by coalesce(updated_at, created_at) desc, created_at desc, id desc
        ) as position
      from oauth_accounts
    ),
    moved as (
      delete from oauth_accounts
      where id in (select id from ranked where position > 1)
      returning id, user_id, provider, provider_user_id, created_at, updated_at
    )
    insert into oauth_accounts_archived
      (id, user_id, provider, provider_user_id, created_at, updated_at)
    select id, user_id, provider, provider_user_id, created_at, updated_at
    from moved
  `.execute(database);

  await sql`
    alter table oauth_accounts
      add column provider_email text null,
      add column last_used_at timestamptz null
  `.execute(database);

  await sql`
    alter table oauth_accounts
      add constraint oauth_accounts_user_provider_key
      unique (user_id, provider)
  `.execute(database);

  // 3. The pending confirmation of a link.
  await sql`
    create table oauth_link_challenges (
      id uuid primary key,
      user_id uuid not null references users (id) on delete cascade,
      provider text not null,
      provider_user_id text not null,
      provider_email text not null,
      expires_at timestamptz not null,
      consumed_at timestamptz null,
      created_at timestamptz not null default current_timestamp
    )
  `.execute(database);

  await sql`
    create index oauth_link_challenges_user_created_idx
      on oauth_link_challenges (user_id, created_at)
  `.execute(database);

  await sql`
    create index oauth_link_challenges_open_expires_idx
      on oauth_link_challenges (expires_at)
      where consumed_at is null
  `.execute(database);

  // 4. The audit trail. No foreign keys: it must outlive the users.
  await sql`
    create table auth_audit_events (
      id uuid primary key default gen_random_uuid(),
      actor_user_id uuid null,
      subject_user_id uuid null,
      event text not null,
      method text null,
      reason text null,
      ip_hash text null,
      created_at timestamptz not null default current_timestamp
    )
  `.execute(database);

  await sql`
    create index auth_audit_events_subject_created_idx
      on auth_audit_events (subject_user_id, created_at)
  `.execute(database);

  await sql`
    create index auth_audit_events_created_idx
      on auth_audit_events (created_at)
  `.execute(database);

  // 5. How the session was started.
  await sql`
    alter table sessions add column auth_method text null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table sessions drop column if exists auth_method`.execute(
    database,
  );

  await sql`drop table if exists auth_audit_events`.execute(database);
  await sql`drop table if exists oauth_link_challenges`.execute(database);

  await sql`
    alter table oauth_accounts
      drop constraint if exists oauth_accounts_user_provider_key
  `.execute(database);

  await sql`
    alter table oauth_accounts
      drop column if exists provider_email,
      drop column if exists last_used_at
  `.execute(database);

  // A Google account linked since may hold an archived row's id: leave
  // those rows out rather than fail.
  await sql`
    insert into oauth_accounts
      (id, user_id, provider, provider_user_id, created_at, updated_at)
    select id, user_id, provider, provider_user_id, created_at, updated_at
    from oauth_accounts_archived
    on conflict do nothing
  `.execute(database);

  await sql`drop table if exists oauth_accounts_archived`.execute(database);

  await sql`
    alter table otp_codes
      drop constraint if exists otp_codes_purpose_valid
  `.execute(database);

  await sql`
    delete from otp_codes
    where purpose = 'oauth_link'
  `.execute(database);

  await sql`
    alter table otp_codes
      add constraint otp_codes_purpose_valid
      check (
        purpose in (
          'login',
          'registration',
          'email_verification',
          'phone_verification',
          'contact_change',
          'active_sessions_verification'
        )
      )
  `.execute(database);
}
