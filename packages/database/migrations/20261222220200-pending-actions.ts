import { sql, type Kysely } from "kysely";

/**
 * VeoAI P1 (chat-first design 5.2, 5.3): `pending_actions`. A connected AI
 * app may ask to publish, delete, change money or a learner's access; it
 * never does it. Each ask is one row, waiting until the person confirms
 * inside ProCodrr (the Confirm page comes in P3), cancels, or it expires.
 * The row keeps the ask's story: asked, seen, decided, proof asked, result.
 * No foreign keys, as in the audit tables.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists pending_actions (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null,
      connection_id uuid,
      door text not null,
      action text not null,
      course_id uuid,
      input jsonb not null,
      stamp text,
      chat_summary text not null,
      page_summary text not null,
      proof_asked boolean not null default false,
      state text not null default 'waiting'
        check (state in ('waiting', 'done', 'cancelled', 'expired', 'failed')),
      result jsonb,
      created_at timestamptz not null default current_timestamp,
      expires_at timestamptz not null,
      seen_at timestamptz,
      decided_at timestamptz
    )
  `.execute(database);
  await sql`
    create index if not exists pending_actions_user_state_idx
      on pending_actions (user_id, state, expires_at)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists pending_actions`.execute(database);
}
