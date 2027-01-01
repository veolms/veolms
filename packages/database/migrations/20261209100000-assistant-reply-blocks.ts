import { sql, type Kysely } from "kysely";

/**
 * Claude-app style replies and per-person choices:
 * - `assistant_cards.blocks`: the reply in order (words, plan checklist,
 *   tool steps, thinking, pictures), changed live by the agent;
 *   `version` goes up with every change so live updates apply in order;
 *   `model`, `effort` and `started_at` for the reply's footer.
 * - `assistant_conversations.model` / `effort`: what the person picked for
 *   their next requests (null: the defaults).
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table assistant_cards
      add column if not exists blocks jsonb not null default '[]'::jsonb,
      add column if not exists version integer not null default 0,
      add column if not exists model text,
      add column if not exists effort text,
      add column if not exists started_at timestamptz
  `.execute(database);
  await sql`
    alter table assistant_conversations
      add column if not exists model text,
      add column if not exists effort text
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table assistant_conversations
      drop column if exists model,
      drop column if exists effort
  `.execute(database);
  await sql`
    alter table assistant_cards
      drop column if exists blocks,
      drop column if exists version,
      drop column if exists model,
      drop column if exists effort,
      drop column if exists started_at
  `.execute(database);
}
