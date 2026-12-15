import { sql, type Kysely } from "kysely";

/**
 * Editor (VS Code) sign-in.
 *
 * - `editor_tokens`: one row per signed-in editor. Only the SHA-256 hash of
 *   the token is stored; revoked rows stay for history.
 * - `editor_embed_codes`: short single-use codes (60 seconds) that carry a
 *   signed-in website user into the editor. Only the hash is stored.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists editor_tokens (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references users (id) on delete cascade,
      token_hash text not null unique,
      label text not null,
      created_at timestamptz not null default current_timestamp,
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
      expires_at timestamptz not null,
      used_at timestamptz
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists editor_embed_codes`.execute(database);
  await sql`drop table if exists editor_tokens`.execute(database);
}
