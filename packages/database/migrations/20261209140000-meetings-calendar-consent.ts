import { sql, type Kysely } from "kysely";

/**
 * Meetings and calendar consent (9 Dec 2026).
 *
 * - `workshops.kind`: 'workshop' (listed, has an audience) or 'meeting'
 *   (a quick live room the team starts for invited people; never listed).
 * - `workshops.link_access`: for a meeting, who may join with its link:
 *   'invited' (only people added to it) or 'anyone' (anyone signed in).
 * - `users.calendar_invites`: the learner's answer to "add classes to my
 *   calendar automatically": null = not asked yet, true = send calendar
 *   invitations by email, false = don't.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table workshops
      add column kind text not null default 'workshop'
        check (kind in ('workshop', 'meeting')),
      add column link_access text not null default 'invited'
        check (link_access in ('invited', 'anyone'))
  `.execute(database);
  await sql`
    alter table users add column calendar_invites boolean
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table users drop column if exists calendar_invites`.execute(
    database,
  );
  await sql`
    alter table workshops
      drop column if exists link_access,
      drop column if exists kind
  `.execute(database);
}
