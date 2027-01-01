import { sql, type Kysely } from "kysely";

/** The developer task the team made from a support ticket: one at a time. */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table support_tickets
      add column if not exists developer_task_id bigint
        references tasks (id) on delete set null
  `.execute(database);
  await sql`
    create unique index if not exists support_tickets_developer_task_idx
      on support_tickets (developer_task_id)
      where developer_task_id is not null
  `.execute(database);
  await sql`
    alter table support_events
      drop constraint if exists support_events_type_valid,
      add constraint support_events_type_valid check (type in (
        'assigned', 'unassigned', 'status_changed', 'priority_changed',
        'category_changed', 'note_pinned', 'note_unpinned', 'note_deleted',
        'developer_task_made'
      ))
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    delete from support_events where type = 'developer_task_made'
  `.execute(database);
  await sql`
    alter table support_events
      drop constraint if exists support_events_type_valid,
      add constraint support_events_type_valid check (type in (
        'assigned', 'unassigned', 'status_changed', 'priority_changed',
        'category_changed', 'note_pinned', 'note_unpinned', 'note_deleted'
      ))
  `.execute(database);
  await sql`
    alter table support_tickets drop column if exists developer_task_id
  `.execute(database);
}
