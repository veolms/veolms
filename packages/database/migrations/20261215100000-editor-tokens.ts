import { sql, type Kysely } from "kysely";

/**
 * Editor (VS Code) sign-in.
 *
 * - `editor_tokens`: one row per signed-in editor. Only the SHA-256 hash of
 *   the token is stored; revoked rows stay for history. A token expires 90
 *   days after it was made. `mfa_verified` records that the login that made
 *   it had actually passed a second factor.
 * - `editor_embed_codes`: short single-use codes (60 seconds). A `handoff`
 *   code carries a signed-in website user to the editor (to be swapped for a
 *   token); an `embed` code is made by an editor token to sign in a page
 *   shown inside the editor, and names that token. Only the hash is stored.
 * - `sessions.editor_token_id`: the logins an editor's embedded pages got,
 *   so signing the token out signs them out, and so they never count as a
 *   signed-in browser for account settings.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists editor_tokens (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references users (id) on delete cascade,
      token_hash text not null unique,
      label text not null,
      mfa_verified boolean not null default false,
      created_at timestamptz not null default current_timestamp,
      expires_at timestamptz not null,
      last_used_at timestamptz,
      revoked_at timestamptz
    )
  `.execute(database);
  await sql`
    create index if not exists editor_tokens_user
      on editor_tokens (user_id)
  `.execute(database);

  await sql`
    create table if not exists editor_embed_codes (
      code_hash text primary key,
      user_id uuid not null references users (id) on delete cascade,
      purpose text not null check (purpose in ('handoff', 'embed')),
      mfa_verified boolean not null default false,
      token_id uuid references editor_tokens (id) on delete cascade,
      expires_at timestamptz not null,
      used_at timestamptz
    )
  `.execute(database);

  await sql`
    alter table sessions
      add column if not exists editor_token_id uuid
        references editor_tokens (id) on delete cascade
  `.execute(database);
  await sql`
    create index if not exists sessions_editor_token
      on sessions (editor_token_id)
      where editor_token_id is not null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists sessions_editor_token`.execute(database);
  await sql`alter table sessions drop column if exists editor_token_id`.execute(
    database,
  );
  await sql`drop table if exists editor_embed_codes`.execute(database);
  await sql`drop table if exists editor_tokens`.execute(database);
}
