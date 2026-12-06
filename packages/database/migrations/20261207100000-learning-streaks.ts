import { sql, type Kysely } from "kysely";

/**
 * Learning streaks: a durable read model, and the rule the day was judged by.
 *
 * Existing `learning_daily_activity` rows become `legacy_v1` and keep the old
 * ">= 60 seconds or >= 1 completion" rule forever. Only rows created after
 * this migration default to `percentage_v1`, so no historical day is silently
 * re-judged.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table learning_daily_activity
      add column if not exists qualified boolean not null default false,
      add column if not exists qualified_at timestamptz,
      add column if not exists streak_threshold_percent smallint,
      add column if not exists qualification_rule text not null
        default 'legacy_v1'
  `.execute(database);

  // Rows created from now on use the percentage rule; existing rows keep the
  // legacy label written above.
  await sql`
    alter table learning_daily_activity
      alter column qualification_rule set default 'percentage_v1'
  `.execute(database);

  await sql`
    alter table learning_daily_activity
      add constraint learning_daily_activity_threshold_range
      check (
        streak_threshold_percent is null
        or streak_threshold_percent between 1 and 100
      )
  `.execute(database);

  await sql`
    create index if not exists learning_daily_activity_qualified_idx
      on learning_daily_activity (user_id, activity_date)
      where qualified
  `.execute(database);

  await sql`
    create table if not exists user_learning_streaks (
      user_id uuid primary key references users(id) on delete cascade,
      current_streak_days integer not null default 0
        check (current_streak_days >= 0),
      best_streak_days integer not null default 0
        check (best_streak_days >= 0),
      current_streak_start_date date,
      best_streak_start_date date,
      best_streak_end_date date,
      last_qualified_date date,
      total_qualified_days integer not null default 0
        check (total_qualified_days >= 0),
      rule_version text not null default 'mixed_v1',
      last_calculated_at timestamptz not null default current_timestamp,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists user_learning_streaks`.execute(database);
  await sql`
    drop index if exists learning_daily_activity_qualified_idx
  `.execute(database);
  await sql`
    alter table learning_daily_activity
      drop constraint if exists learning_daily_activity_threshold_range
  `.execute(database);
  await sql`
    alter table learning_daily_activity
      drop column if exists qualification_rule,
      drop column if exists streak_threshold_percent,
      drop column if exists qualified_at,
      drop column if exists qualified
  `.execute(database);
}
