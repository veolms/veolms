import { sql, type Kysely } from "kysely";

/**
 * Closing a learner's account, both ways.
 *
 * `account_deactivations`: who closed an account, when and why. One row while
 * it is closed; restoring takes it away. The closing itself is the existing
 * `users.is_deleted`, so `users` is not changed here.
 *
 * `account_deletion_files`: files of an account deleted for good, still to be
 * removed from storage. Written with the deletion, worked off after it.
 *
 * The indexes: deleting a post or a notice looks for what hangs on it, and
 * without an index read the whole table once for each. Plain `create index`,
 * as the migrator runs in a transaction: writes to these four tables wait
 * for the build, and `users` is not touched.
 *
 * Only new tables, indexes and two permissions: the running code does not
 * notice.
 */
const indexes = [
  ["idx_learning_replies_parent", "learning_replies", "parent_reply_id"],
  ["idx_learning_bookmarks_thread", "learning_bookmarks", "thread_id"],
  ["idx_push_deliveries_notification", "push_deliveries", "notification_id"],
  [
    "idx_quiz_attempts_prefilled_from",
    "quiz_attempts",
    "prefilled_from_attempt_id",
  ],
] as const;

const permissions = [
  ["student.deactivate", "Deactivate and restore a learner's account"],
  ["student.delete", "Delete a learner's account for good"],
] as const;

export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists account_deactivations (
      user_id uuid primary key references users (id) on delete cascade,
      deactivated_by uuid references users (id) on delete set null,
      reason text,
      created_at timestamptz not null default current_timestamp
    )
  `.execute(database);
  await sql`
    create index if not exists idx_account_deactivations_by
      on account_deactivations (deactivated_by)
  `.execute(database);

  await sql`
    create table if not exists account_deletion_files (
      id uuid primary key default gen_random_uuid(),
      storage_key text not null check (length(storage_key) > 20),
      is_prefix boolean not null default false,
      attempt_count integer not null default 0,
      next_attempt_at timestamptz not null default current_timestamp,
      last_error text,
      created_at timestamptz not null default current_timestamp
    )
  `.execute(database);
  await sql`
    create index if not exists idx_account_deletion_files_due
      on account_deletion_files (next_attempt_at)
  `.execute(database);

  for (const [name, table, column] of indexes) {
    await sql`
      create index if not exists ${sql.ref(name)}
        on ${sql.table(table)} (${sql.ref(column)})
        where ${sql.ref(column)} is not null
    `.execute(database);
  }

  for (const [key, description] of permissions) {
    await sql`
      insert into permissions (id, permission_key, domain, description)
      values (gen_random_uuid(), ${key}, 'student', ${description})
      on conflict do nothing
    `.execute(database);
    // Admins only; any other role is given it in the role editor.
    await sql`
      insert into role_permissions (role_id, permission_id, effect)
      select roles.id, permissions.id, 'allow'
      from roles
      join permissions on permissions.permission_key = ${key}
      where roles.name = 'admin'
      on conflict (role_id, permission_id) do update set effect = 'allow'
    `.execute(database);
  }
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    delete from permissions
    where permission_key in ('student.deactivate', 'student.delete')
  `.execute(database);
  for (const [name] of indexes) {
    await sql`drop index if exists ${sql.ref(name)}`.execute(database);
  }
  await sql`drop table if exists account_deletion_files`.execute(database);
  await sql`drop table if exists account_deactivations`.execute(database);
}
