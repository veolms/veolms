import { sql, type Kysely } from "kysely";

/**
 * When the team changes the category or the owner of a ticket the Veo Agent
 * made, that is kept (`veo_agent_corrections`: one net change a ticket while
 * it waits), and an admin may let the agent use it as an example.
 * `support_tickets.veo_proposal_id` says which tickets the agent made.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table support_tickets
      add column if not exists veo_proposal_id uuid
        references veo_agent_proposals(id) on delete set null
  `.execute(database);
  await sql`
    create unique index if not exists support_tickets_veo_proposal_idx
      on support_tickets (veo_proposal_id) where veo_proposal_id is not null
  `.execute(database);
  // The new tickets it made so far, not the ones it only added words to.
  await sql`
    update support_tickets as ticket
    set veo_proposal_id = proposal.id
    from veo_agent_proposals as proposal
    where proposal.kind = 'ticket'
      and proposal.state = 'confirmed'
      and coalesce(jsonb_typeof(proposal.draft -> 'target'), 'null') = 'null'
      and proposal.result ->> 'id' = ticket.id::text
      and ticket.veo_proposal_id is null
  `.execute(database);
  await sql`
    create table if not exists veo_agent_corrections (
      id uuid primary key default gen_random_uuid(),
      ticket_id uuid not null references support_tickets(id) on delete cascade,
      changed_by uuid references users(id) on delete set null,
      changed_at timestamptz not null default now(),
      old_category text not null,
      new_category text not null,
      old_owner_id uuid references users(id) on delete set null,
      new_owner_id uuid references users(id) on delete set null,
      status text not null default 'pending' check (
        status in ('pending', 'approved', 'rejected', 'withdrawn', 'superseded')
      ),
      example_text text,
      reviewed_by uuid references users(id) on delete set null,
      reviewed_at timestamptz,
      version integer not null default 1,
      constraint veo_agent_corrections_example_check check (
        status <> 'approved' or example_text is not null
      )
    )
  `.execute(database);
  await sql`
    create unique index if not exists veo_agent_corrections_waiting_idx
      on veo_agent_corrections (ticket_id) where status = 'pending'
  `.execute(database);
  await sql`
    create index if not exists veo_agent_corrections_ticket_idx
      on veo_agent_corrections (ticket_id)
  `.execute(database);
  await sql`
    create index if not exists veo_agent_corrections_status_idx
      on veo_agent_corrections (status, changed_at desc)
  `.execute(database);
  // For the totals.
  await sql`
    create index if not exists veo_agent_audit_unanswered_idx
      on veo_agent_audit (at) where action = 'unanswered'
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists veo_agent_audit_unanswered_idx`.execute(
    database,
  );
  await sql`drop table if exists veo_agent_corrections`.execute(database);
  await sql`drop index if exists support_tickets_veo_proposal_idx`.execute(
    database,
  );
  await sql`
    alter table support_tickets drop column if exists veo_proposal_id
  `.execute(database);
}
