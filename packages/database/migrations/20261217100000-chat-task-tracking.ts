import { sql, type Kysely } from "kysely";

/**
 * Chat task tracking (CHAT_TASKS_PLAN_V2.md, part B): a task gets a title,
 * an assignee, a status (todo, doing, done) and a due day. Rows made before
 * this keep their meaning: done_at set means done, otherwise to do, titled
 * with the start of their message. `done_at` and `done_by` stay.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table chat_tasks
      add column if not exists id bigint generated always as identity,
      add column if not exists title text,
      add column if not exists assignee_id uuid references users (id) on delete set null,
      add column if not exists status text not null default 'todo',
      add column if not exists due_on date,
      add column if not exists status_changed_at timestamptz not null default current_timestamp,
      add column if not exists status_changed_by uuid references users (id)
  `.execute(database);
  await sql`
    update chat_tasks t
    set status = case when t.done_at is not null then 'done' else 'todo' end,
        status_changed_at = coalesce(t.done_at, t.created_at),
        status_changed_by = coalesce(t.done_by, t.created_by),
        title = coalesce(
          nullif(left(btrim(regexp_replace(m.body, '\\s+', ' ', 'g')), 200), ''),
          'Task'
        )
    from chat_messages m
    where m.room_id = t.room_id and m.seq = t.message_seq and t.title is null
  `.execute(database);
  await sql`update chat_tasks set title = 'Task' where title is null`.execute(
    database,
  );
  await sql`alter table chat_tasks alter column title set not null`.execute(
    database,
  );
  await sql`
    alter table chat_tasks
      add constraint chat_tasks_status_check check (status in ('todo', 'doing', 'done'))
  `.execute(database);
  await sql`create unique index if not exists chat_tasks_id on chat_tasks (id)`.execute(
    database,
  );
  await sql`
    create index if not exists chat_tasks_by_assignee
      on chat_tasks (assignee_id) where status <> 'done'
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists chat_tasks_by_assignee`.execute(database);
  await sql`drop index if exists chat_tasks_id`.execute(database);
  await sql`
    alter table chat_tasks
      drop constraint if exists chat_tasks_status_check,
      drop column if exists status_changed_by,
      drop column if exists status_changed_at,
      drop column if exists due_on,
      drop column if exists status,
      drop column if exists assignee_id,
      drop column if exists title,
      drop column if exists id
  `.execute(database);
}
