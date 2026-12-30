import { sql, type Kysely } from "kysely";

/**
 * Support's owners get a backup: `support_routes.backup` marks who takes a
 * category's tickets while nobody of its owners can, and `support_away` says
 * who is away. At most one backup for a category. Also the index that finds
 * solved reports with a title like a new one's.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table support_routes
      add column if not exists backup boolean not null default false
  `.execute(database);
  await sql`
    create unique index if not exists support_routes_one_backup_idx
      on support_routes (category) where backup
  `.execute(database);
  // For "solved reports like this one".
  await sql`
    create index if not exists support_tickets_solved_title_idx
      on support_tickets using gin (lower(title) gin_trgm_ops)
      where kind = 'problem' and status = 'resolved'
  `.execute(database);
  await sql`
    create table if not exists support_away (
      user_id uuid primary key references users(id) on delete cascade,
      set_by uuid references users(id) on delete set null,
      since timestamptz not null default now()
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists support_away`.execute(database);
  await sql`drop index if exists support_tickets_solved_title_idx`.execute(
    database,
  );
  await sql`delete from support_routes where backup`.execute(database);
  await sql`drop index if exists support_routes_one_backup_idx`.execute(
    database,
  );
  await sql`alter table support_routes drop column if exists backup`.execute(
    database,
  );
}
