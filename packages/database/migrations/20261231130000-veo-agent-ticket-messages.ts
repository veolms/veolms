import { sql, type Kysely } from "kysely";

/**
 * Messages the Veo Agent wrote to a person for the team: from a team member,
 * or about a ticket that was finished. A reply to one goes to its ticket and
 * its writer hears of it.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists veo_agent_team_messages (
      room_id uuid not null
        references veo_agent_conversations (room_id) on delete cascade,
      seq bigint not null,
      ticket_id uuid references support_tickets (id) on delete set null,
      sender_id uuid references users (id) on delete set null,
      created_at timestamptz not null default now(),
      primary key (room_id, seq)
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists veo_agent_team_messages`.execute(database);
}
