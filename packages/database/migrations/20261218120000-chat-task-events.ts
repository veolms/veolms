import { sql, type Kysely } from "kysely";

/**
 * Task management v3 (TASK_MANAGEMENT_PLAN.md): who gave a task and who
 * forwarded it, and a short timeline of what happened to it. A forward moves
 * the task itself (same id) to the new assignee's chat, so the timeline
 * stays with it.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table chat_tasks
      add column if not exists assigned_by uuid references users (id) on delete set null,
      add column if not exists forwarded_by uuid references users (id) on delete set null,
      add column if not exists forwarded_at timestamptz
  `.execute(database);
  await sql`update chat_tasks set assigned_by = created_by where assigned_by is null`.execute(
    database,
  );
  await sql`
    create table if not exists chat_task_events (
      id bigint generated always as identity primary key,
      task_id bigint not null references chat_tasks (id) on delete cascade,
      actor_id uuid references users (id) on delete set null,
      kind text not null
        check (kind in ('created', 'assigned', 'status', 'title', 'due', 'forwarded')),
      from_value text,
      to_value text,
      created_at timestamptz not null default current_timestamp
    )
  `.execute(database);
  await sql`
    create index if not exists chat_task_events_by_task
      on chat_task_events (task_id, id)
  `.execute(database);
  await sql`
    create index if not exists chat_tasks_by_giver
      on chat_tasks (assigned_by) where status <> 'done'
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists chat_tasks_by_giver`.execute(database);
  await sql`drop table if exists chat_task_events`.execute(database);
  await sql`
    alter table chat_tasks
      drop column if exists forwarded_at,
      drop column if exists forwarded_by,
      drop column if exists assigned_by
  `.execute(database);
}
