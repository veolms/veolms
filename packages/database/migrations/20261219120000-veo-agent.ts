import { sql, type Kysely } from "kysely";

/**
 * The VeoLMS Agent: a chat member anyone talks to in a private chat to make
 * tasks and support tickets in plain words (text, voice, photos, video,
 * files). It never writes by itself: it drafts, the person confirms.
 *
 * - the agent's user row (no email, no phone: it can never sign in);
 * - `veo_agent_conversations`: one private chat per person;
 * - `veo_agent_proposals`: one card per thing it offers to make (state,
 *   draft, a question when it needs an answer, what was made);
 * - `veo_agent_audit`: every decision and action, append only;
 * - `tasks.category` and `support_routes` (which support people take which
 *   category), the "category-wise" part of routing and filtering.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    insert into users (id, email, phone_no, username, display_name)
    values (
      '00000000-0000-4000-a000-000000000002', null, null,
      'veolms-agent', 'VeoLMS Agent'
    )
    on conflict (id) do nothing
  `.execute(database);

  await sql`
    create table if not exists veo_agent_conversations (
      room_id uuid primary key references chat_rooms(id) on delete cascade,
      user_id uuid not null unique references users(id) on delete cascade,
      created_at timestamptz not null default now()
    )
  `.execute(database);

  await sql`
    create table if not exists veo_agent_proposals (
      id uuid primary key,
      room_id uuid not null references veo_agent_conversations(room_id) on delete cascade,
      user_id uuid not null references users(id) on delete cascade,
      source_seq bigint not null,
      item smallint not null default 0,
      kind text not null check (kind in ('task', 'ticket', 'ask')),
      state text not null default 'pending'
        check (state in ('needs_input', 'pending', 'confirmed', 'cancelled', 'undone', 'failed')),
      draft jsonb,
      question jsonb,
      result jsonb,
      message_seq bigint,
      decision_model text,
      prompt_version text,
      failure_code text,
      version integer not null default 1,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      confirmed_at timestamptz,
      unique (room_id, source_seq, item)
    )
  `.execute(database);

  await sql`
    create index if not exists veo_agent_proposals_room_idx
      on veo_agent_proposals (room_id, created_at desc)
  `.execute(database);

  await sql`
    create table if not exists veo_agent_audit (
      id bigint generated always as identity primary key,
      at timestamptz not null default now(),
      user_id uuid not null,
      room_id uuid,
      source_seq bigint,
      proposal_id uuid,
      action text not null,
      ok boolean not null default true,
      model text,
      prompt_version text,
      error_code text,
      detail jsonb not null default '{}'::jsonb
    )
  `.execute(database);

  await sql`
    create index if not exists veo_agent_audit_user_at_idx
      on veo_agent_audit (user_id, at desc)
  `.execute(database);

  // Append only: a line, once written, is never changed or removed.
  await sql`
    create or replace function veo_agent_audit_append_only() returns trigger
    language plpgsql as $$
    begin
      raise exception 'veo_agent_audit is append only';
    end;
    $$
  `.execute(database);
  await sql`drop trigger if exists veo_agent_audit_append_only on veo_agent_audit`.execute(
    database,
  );
  await sql`
    create trigger veo_agent_audit_append_only
      before update or delete on veo_agent_audit
      for each row execute function veo_agent_audit_append_only()
  `.execute(database);

  await sql`
    alter table tasks add column if not exists category text
      check (category in ('course', 'video', 'content', 'bug', 'payments', 'marketing', 'operations', 'other'))
  `.execute(database);

  await sql`
    create index if not exists tasks_category_idx on tasks (category)
      where category is not null
  `.execute(database);

  await sql`
    create table if not exists support_routes (
      category text not null,
      user_id uuid not null references users(id) on delete cascade,
      created_at timestamptz not null default now(),
      primary key (category, user_id)
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists support_routes`.execute(database);
  await sql`drop index if exists tasks_category_idx`.execute(database);
  await sql`alter table tasks drop column if exists category`.execute(database);
  await sql`drop table if exists veo_agent_audit`.execute(database);
  await sql`drop function if exists veo_agent_audit_append_only()`.execute(
    database,
  );
  await sql`drop table if exists veo_agent_proposals`.execute(database);
  await sql`drop table if exists veo_agent_conversations`.execute(database);
  await sql`delete from users where id = '00000000-0000-4000-a000-000000000002'`.execute(
    database,
  );
}
