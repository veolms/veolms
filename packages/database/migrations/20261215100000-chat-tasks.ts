import { sql, type Kysely } from "kysely";

/**
 * Chat tasks (CHAT_TASKS_PLAN.md): a message marked as a task, open or done.
 * The task's text and files are the message's own; nothing is copied.
 *
 * - `chat_tasks`: one row per task message. Goes with the message.
 * - `chat_task_reminder_runs`: one row per day the 10:00 reminder ran, so it
 *   runs once a day however many API servers there are.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists chat_tasks (
      room_id uuid not null,
      message_seq bigint not null,
      created_by uuid not null references users (id),
      created_at timestamptz not null default current_timestamp,
      done_at timestamptz,
      done_by uuid references users (id),
      primary key (room_id, message_seq),
      foreign key (room_id, message_seq) references chat_messages (room_id, seq) on delete cascade
    )
  `.execute(database);
  await sql`
    create index if not exists chat_tasks_open_by_room
      on chat_tasks (room_id) where done_at is null
  `.execute(database);

  await sql`
    create table if not exists chat_task_reminder_runs (
      run_date date primary key,
      ran_at timestamptz not null default current_timestamp
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists chat_task_reminder_runs`.execute(database);
  await sql`drop table if exists chat_tasks`.execute(database);
}
