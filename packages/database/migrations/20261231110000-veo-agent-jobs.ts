import { sql, type Kysely } from "kysely";

/**
 * Messages to the Veo Agent, each saved as a job together with the message
 * itself, so a restart in the middle of reading one never loses it.
 *
 * `answered_at`: the whole answer (cards, `replies`) is saved; what is left
 * is to write it into the chat, which can be done again without repeating.
 * `quick`: a short message, read together with those sent right after it
 * (`with_seqs`). `changes`: how often a message it was read from was edited
 * or deleted; above 0 the job reads it again for the drafts it made.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists veo_agent_jobs (
      id uuid primary key default gen_random_uuid(),
      room_id uuid not null
        references veo_agent_conversations (room_id) on delete cascade,
      user_id uuid not null references users (id) on delete cascade,
      source_seq bigint not null,
      quick boolean not null default false,
      with_seqs bigint[] not null default '{}',
      changes integer not null default 0,
      status text not null default 'queued',
      attempts integer not null default 0,
      available_at timestamptz not null default now(),
      lease_token uuid,
      lease_until timestamptz,
      answered_at timestamptz,
      replies jsonb not null default '[]'::jsonb,
      closed_proposal_id uuid,
      error_code text,
      created_at timestamptz not null default now(),
      finished_at timestamptz,
      constraint veo_agent_jobs_message unique (room_id, source_seq),
      constraint veo_agent_jobs_status_valid check (
        status in ('queued', 'running', 'done', 'failed')
      ),
      constraint veo_agent_jobs_lease_valid check (
        (status = 'running') =
          (lease_token is not null and lease_until is not null)
      )
    )
  `.execute(database);
  // The work still to do, in each chat's order.
  await sql`
    create index if not exists idx_veo_agent_jobs_open
      on veo_agent_jobs (room_id, source_seq)
      where status in ('queued', 'running')
  `.execute(database);
  await sql`
    create index if not exists idx_veo_agent_jobs_finished
      on veo_agent_jobs (finished_at)
      where finished_at is not null
  `.execute(database);
  await sql`
    alter table veo_agent_proposals
      add column if not exists job_id uuid
        references veo_agent_jobs (id) on delete set null
  `.execute(database);
  await sql`
    create index if not exists idx_veo_agent_proposals_job
      on veo_agent_proposals (job_id)
      where job_id is not null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table veo_agent_proposals drop column if exists job_id`.execute(
    database,
  );
  await sql`drop table if exists veo_agent_jobs`.execute(database);
}
