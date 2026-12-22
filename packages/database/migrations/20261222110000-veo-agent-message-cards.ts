import { sql, type Kysely } from "kysely";

/** Veo Agent cards gain a kind: a message a team member sends a learner. */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table veo_agent_proposals
      drop constraint if exists veo_agent_proposals_kind_check,
      add constraint veo_agent_proposals_kind_check
        check (kind in ('task', 'ticket', 'ask', 'message'))
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  // The rows stay (the audit trail points at them), as dropped questions.
  await sql`
    update veo_agent_proposals
    set kind = 'ask', state = 'cancelled', draft = null, question = null
    where kind = 'message'
  `.execute(database);
  await sql`
    alter table veo_agent_proposals
      drop constraint if exists veo_agent_proposals_kind_check,
      add constraint veo_agent_proposals_kind_check
        check (kind in ('task', 'ticket', 'ask'))
  `.execute(database);
}
