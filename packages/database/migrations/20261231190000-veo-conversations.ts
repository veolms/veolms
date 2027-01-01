import { sql, type Kysely } from "kysely";

/**
 * The support team may read a chat with the Veo Agent, and answer in its
 * place. `staff_from_seq` is the first message they may read: it is set once,
 * when the person's app has told them so, and what was written before stays
 * private. While `taken_at` is set a team member answers and the agent is
 * quiet; `handoff` counts how often that happened.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table veo_agent_conversations
      add column if not exists staff_from_seq bigint,
      add column if not exists taken_by uuid
        references users(id) on delete set null,
      add column if not exists taken_at timestamptz,
      add column if not exists last_staff_at timestamptz,
      add column if not exists handoff integer not null default 0
  `.execute(database);
  await sql`
    create index if not exists veo_agent_conversations_taken_idx
      on veo_agent_conversations (last_staff_at) where taken_at is not null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    drop index if exists veo_agent_conversations_taken_idx
  `.execute(database);
  await sql`
    alter table veo_agent_conversations
      drop column if exists handoff,
      drop column if exists last_staff_at,
      drop column if exists taken_at,
      drop column if exists taken_by,
      drop column if exists staff_from_seq
  `.execute(database);
}
