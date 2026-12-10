import { sql, type Kysely } from "kysely";

/**
 * Points, achievements and leaderboards (backend foundation).
 *
 * - `points_rule_versions`: versioned reward rules. Only one row is active;
 *   a change retires it and activates a new row, so old ledger entries keep
 *   the rules they were earned under.
 * - `points_ledger`: append-only and authoritative. A unique `dedupe_key` is
 *   what makes at-least-once processing safe: the same event cannot be
 *   awarded twice, even under concurrent workers.
 * - `points_daily_totals` and `points_leaderboard_totals`: rebuildable read
 *   models used by the daily cap and by ranking queries.
 * - `achievement_definitions` and `user_achievement_awards`: badges are
 *   individual rows (a learner can own "Monthly Champion" many times), not a
 *   boolean on the user.
 * - `user_gamification_settings`: leaderboard visibility is deliberately
 *   separate from `progress_shared`.
 *
 * The seeded rule version is a DRAFT with every reward disabled. Nothing is
 * awarded until an admin reviews the values and activates a version.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists points_rule_versions (
      id uuid primary key default gen_random_uuid(),
      version integer not null unique check (version > 0),
      status text not null default 'draft'
        check (status in ('draft', 'active', 'retired')),
      rules jsonb not null,
      effective_from timestamptz not null default current_timestamp,
      effective_to timestamptz,
      created_by uuid references users (id) on delete set null,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp,
      constraint points_rule_versions_effective_range
        check (effective_to is null or effective_to >= effective_from)
    )
  `.execute(database);

  // One active version at a time. Retired drafts stay readable forever.
  await sql`
    create unique index if not exists points_rule_versions_one_active
      on points_rule_versions (status)
      where status = 'active'
  `.execute(database);

  await sql`
    create table if not exists points_ledger (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references users (id) on delete cascade,
      points integer not null,
      category text not null check (
        category in (
          'DAILY_LEARNING',
          'EXTRA_STUDY',
          'QUIZ_PARTICIPATION',
          'QUIZ_ACCURACY',
          'STREAK_REWARD',
          'ACHIEVEMENT_REWARD',
          'ADMIN_ADJUSTMENT'
        )
      ),
      entry_kind text not null default 'award'
        check (entry_kind in ('award', 'adjustment')),
      reason text not null,
      source_type text,
      source_id text,
      activity_date date not null,
      time_zone text not null,
      rule_version_id uuid references points_rule_versions (id)
        on delete restrict,
      dedupe_key text not null unique,
      adjustment_of_id uuid references points_ledger (id) on delete set null,
      metadata jsonb not null default '{}'::jsonb,
      created_by uuid references users (id) on delete set null,
      created_at timestamptz not null default current_timestamp,
      constraint points_ledger_award_not_negative
        check (entry_kind = 'adjustment' or points >= 0),
      constraint points_ledger_adjustment_of_other
        check (adjustment_of_id is null or adjustment_of_id <> id)
    )
  `.execute(database);

  await sql`
    create index if not exists points_ledger_user_date_idx
      on points_ledger (user_id, activity_date)
  `.execute(database);
  await sql`
    create index if not exists points_ledger_user_category_date_idx
      on points_ledger (user_id, category, activity_date)
  `.execute(database);
  await sql`
    create index if not exists points_ledger_user_created_idx
      on points_ledger (user_id, created_at desc)
  `.execute(database);
  await sql`
    create index if not exists points_ledger_activity_date_idx
      on points_ledger (activity_date)
  `.execute(database);

  await sql`
    create table if not exists points_daily_totals (
      user_id uuid not null references users (id) on delete cascade,
      activity_date date not null,
      -- Cumulative, unlike one ledger row: a wider type avoids an overflow
      -- when the daily cap is disabled on a long-lived account.
      points bigint not null default 0,
      updated_at timestamptz not null default current_timestamp,
      primary key (user_id, activity_date)
    )
  `.execute(database);

  await sql`
    create table if not exists points_leaderboard_totals (
      period_kind text not null check (period_kind in ('week', 'month', 'all_time')),
      period_key text not null,
      user_id uuid not null references users (id) on delete cascade,
      -- All-time totals are unbounded, so this is wider than a ledger row.
      points bigint not null default 0,
      updated_at timestamptz not null default current_timestamp,
      primary key (period_kind, period_key, user_id)
    )
  `.execute(database);
  await sql`
    create index if not exists points_leaderboard_totals_rank_idx
      on points_leaderboard_totals
        (period_kind, period_key, points desc, user_id)
  `.execute(database);

  await sql`
    create table if not exists achievement_definitions (
      id uuid primary key default gen_random_uuid(),
      key text not null unique,
      family text not null,
      name text not null,
      description text not null,
      award_mode text not null check (award_mode in ('once', 'per_period', 'manual')),
      is_permanent boolean not null default true,
      is_stackable boolean not null default false,
      criteria jsonb not null default '{"status":"pending_approval"}'::jsonb,
      is_active boolean not null default false,
      is_public boolean not null default true,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp
    )
  `.execute(database);

  await sql`
    create table if not exists user_achievement_awards (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references users (id) on delete cascade,
      achievement_id uuid not null references achievement_definitions (id)
        on delete restrict,
      award_key text not null unique,
      award_period_start date,
      award_period_end date,
      awarded_at timestamptz not null default current_timestamp,
      expires_at timestamptz,
      evidence jsonb not null default '{}'::jsonb,
      metadata jsonb not null default '{}'::jsonb,
      awarded_by uuid references users (id) on delete set null,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp,
      constraint user_achievement_awards_period_range
        check (
          award_period_start is null
          or award_period_end is null
          or award_period_end >= award_period_start
        )
    )
  `.execute(database);
  await sql`
    create index if not exists user_achievement_awards_user_idx
      on user_achievement_awards (user_id, expires_at)
  `.execute(database);
  await sql`
    create index if not exists user_achievement_awards_achievement_idx
      on user_achievement_awards (achievement_id, award_period_start)
  `.execute(database);
  await sql`
    create index if not exists user_achievement_awards_user_achievement_idx
      on user_achievement_awards (user_id, achievement_id)
  `.execute(database);

  await sql`
    create table if not exists gamification_period_finalizations (
      period_kind text not null check (period_kind in ('week', 'month')),
      period_key text not null,
      finalized_at timestamptz not null default current_timestamp,
      winner_count integer not null check (winner_count >= 0),
      rule_version_id uuid references points_rule_versions (id)
        on delete set null,
      primary key (period_kind, period_key)
    )
  `.execute(database);

  await sql`
    create table if not exists user_gamification_settings (
      user_id uuid primary key references users (id) on delete cascade,
      leaderboard_visible boolean not null default false,
      show_achievements boolean not null default false,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp
    )
  `.execute(database);

  await sql`
    create table if not exists gamification_audit_events (
      id uuid primary key default gen_random_uuid(),
      actor_user_id uuid references users (id) on delete set null,
      action text not null,
      target_type text,
      target_id text,
      details jsonb not null default '{}'::jsonb,
      ip_address text,
      user_agent text,
      created_at timestamptz not null default current_timestamp
    )
  `.execute(database);
  await sql`
    create index if not exists gamification_audit_events_created_idx
      on gamification_audit_events (created_at desc)
  `.execute(database);

  // Draft rules: every reward disabled. The numbers are illustrative and
  // exist only so an admin has something concrete to review before
  // activating a version. No ledger entry can be written from this row.
  await sql`
    insert into points_rule_versions (version, status, rules, effective_from)
    values (
      1,
      'draft',
      ${JSON.stringify({
        dailyQualification: { enabled: false, points: 10 },
        dailyGoalCompletion: { enabled: false, points: 15 },
        extraStudy: {
          enabled: false,
          blockMinutes: 10,
          tiers: [
            { upToExtraMinutes: 30, pointsPerBlock: 5 },
            { upToExtraMinutes: 60, pointsPerBlock: 3 },
          ],
        },
        quizParticipation: { enabled: false, points: 5 },
        quizAccuracy: { enabled: false, pointsPerCorrectAnswer: 2 },
        streakMilestones: {
          enabled: false,
          rewards: { "7": 50, "30": 200, "100": 750, "365": 3000 },
        },
        dailyPointsCap: { enabled: true, points: 100 },
        categoryCaps: [],
        leaderboard: {
          weeklyWinnerCount: 0,
          monthlyWinnerCount: 0,
          finalizeGraceHours: 24,
        },
      })}::jsonb,
      current_timestamp
    )
    on conflict (version) do nothing
  `.execute(database);

  await sql`
    insert into achievement_definitions
      (key, family, name, description, award_mode, is_permanent,
       is_stackable, criteria, is_active, is_public)
    values
      (
        'chosen_procodrr',
        'consistency',
        'The Chosen ProCodrr',
        'An annual badge for a year of sustained learning. Eligibility is pending approval.',
        'once',
        true,
        false,
        '{"status":"pending_approval"}'::jsonb,
        false,
        true
      ),
      (
        'all_time',
        'consistency',
        'All-Time',
        'A permanent badge for long-term learning consistency. Eligibility is pending approval.',
        'once',
        true,
        false,
        '{"status":"pending_approval"}'::jsonb,
        false,
        true
      ),
      (
        'monthly_champion',
        'leaderboard',
        'Monthly Champion',
        'Awarded to the top learners of a calendar month. Each month won is a separate badge.',
        'per_period',
        true,
        true,
        '{"type":"leaderboard_top","period":"month"}'::jsonb,
        true,
        true
      ),
      (
        'weekly_elite',
        'leaderboard',
        'Weekly Elite',
        'Awarded to the top learners of a calendar week. It expires when the next week begins.',
        'per_period',
        false,
        true,
        '{"type":"leaderboard_top","period":"week"}'::jsonb,
        true,
        true
      )
    on conflict (key) do nothing
  `.execute(database);

  for (const key of ["gamification.read", "gamification.manage"]) {
    await sql`
      insert into permissions (id, permission_key, domain, description)
      values (
        gen_random_uuid(),
        ${key},
        'gamification',
        ${`Permission to perform ${key}`}
      )
      on conflict (permission_key) do nothing
    `.execute(database);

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
    delete from role_permissions
    using roles, permissions
    where role_permissions.role_id = roles.id
      and role_permissions.permission_id = permissions.id
      and roles.name = 'admin'
      and permissions.permission_key in ('gamification.read', 'gamification.manage')
  `.execute(database);
  await sql`
    delete from permissions
    where permission_key in ('gamification.read', 'gamification.manage')
  `.execute(database);

  await sql`drop table if exists user_gamification_settings`.execute(database);
  await sql`drop table if exists gamification_audit_events`.execute(database);
  await sql`
    drop table if exists gamification_period_finalizations
  `.execute(database);
  await sql`drop table if exists user_achievement_awards`.execute(database);
  await sql`drop table if exists achievement_definitions`.execute(database);
  await sql`drop table if exists points_leaderboard_totals`.execute(database);
  await sql`drop table if exists points_daily_totals`.execute(database);
  await sql`drop table if exists points_ledger`.execute(database);
  await sql`drop table if exists points_rule_versions`.execute(database);
}
