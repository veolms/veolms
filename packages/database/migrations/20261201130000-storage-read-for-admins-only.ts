import { sql, type Kysely } from "kysely";

/**
 * Settings > Student storage is for administrators again: it lists every
 * learner's name and email, not only those of the instructor's own courses.
 * Undoes 20261124130000; the API asks for an academy-wide role besides, so
 * nothing rests on this row.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    delete from role_permissions
    where role_id in (select id from roles where name = 'instructor')
      and permission_id in (
        select id from permissions where permission_key = 'storage.read'
      )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    insert into role_permissions (role_id, permission_id, effect)
    select roles.id, permissions.id, 'allow'
    from roles
    join permissions on permissions.permission_key = 'storage.read'
    where roles.name = 'instructor'
    on conflict (role_id, permission_id) do update set effect = 'allow'
  `.execute(database);
}
