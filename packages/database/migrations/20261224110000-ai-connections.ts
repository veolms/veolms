import { sql, type Kysely } from "kysely";

/**
 * VeoAI P2 (chat-first design 2.4): staff connect their own AI app.
 *
 * - `ai_clients`: the apps that may ask to connect. `cimd`: the id is the
 *   web address of the app's own file, kept for a day (`fetched_at`); `dcr`:
 *   the app registered itself.
 * - `ai_connections`: one row per Allow or per personal key. It ends 90 days
 *   after `last_mfa_at` whatever happens; revoked rows stay for history.
 * - `ai_auth_codes`: the one-time codes of a browser sign-in (60 seconds).
 * - `ai_connection_tokens`: access and refresh tokens and personal keys.
 * Secrets are stored as SHA-256 hashes only.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists ai_clients (
      id text primary key,
      kind text not null check (kind in ('cimd', 'dcr')),
      name text not null,
      redirect_uris jsonb not null,
      fetched_at timestamptz,
      created_at timestamptz not null default current_timestamp
    )
  `.execute(database);
  await sql`
    create table if not exists ai_connections (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references users (id) on delete cascade,
      client_id text,
      app_name text not null,
      return_host text,
      kind text not null check (kind in ('oauth', 'key')),
      checked boolean not null default false,
      scopes text[] not null,
      created_at timestamptz not null default current_timestamp,
      last_used_at timestamptz,
      last_mfa_at timestamptz not null,
      revoked_at timestamptz
    )
  `.execute(database);
  await sql`
    create index if not exists ai_connections_user_idx
      on ai_connections (user_id)
  `.execute(database);
  await sql`
    create table if not exists ai_auth_codes (
      code_hash text primary key,
      client_id text not null,
      user_id uuid not null references users (id) on delete cascade,
      redirect_uri text not null,
      code_challenge text not null,
      scopes text[] not null,
      mfa_at timestamptz not null,
      expires_at timestamptz not null,
      used_at timestamptz,
      connection_id uuid references ai_connections (id) on delete cascade
    )
  `.execute(database);
  await sql`
    create table if not exists ai_connection_tokens (
      token_hash text primary key,
      connection_id uuid not null
        references ai_connections (id) on delete cascade,
      kind text not null check (kind in ('access', 'refresh', 'key')),
      expires_at timestamptz not null,
      replaced_at timestamptz
    )
  `.execute(database);
  await sql`
    create index if not exists ai_connection_tokens_connection_idx
      on ai_connection_tokens (connection_id)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists ai_connection_tokens`.execute(database);
  await sql`drop table if exists ai_auth_codes`.execute(database);
  await sql`drop table if exists ai_connections`.execute(database);
  await sql`drop table if exists ai_clients`.execute(database);
}
