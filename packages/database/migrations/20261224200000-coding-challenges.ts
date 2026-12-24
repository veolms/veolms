import { sql, type Kysely } from "kysely";

/**
 * Coding challenges: a layer on one course that gives its labs days,
 * patterns, project parts and points.
 *
 * - `coding_challenges`: the file staff import, and whether it is published.
 * - `coding_challenge_items`: which lab is which item; rebuilt on import.
 * - Everything a learner earns (`_enrolments`, `_completions`,
 *   `_mock_starts`, `_solves`, `_picks`) stays through an import. Solves and
 *   picks therefore name their lab without a foreign key: they outlive it.
 * - `coding_exercise_versions.slow_solution_files`: the slow answer a lab
 *   with generated inputs needs to be published.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table coding_exercise_versions
      add column slow_solution_files jsonb not null default '[]'
  `.execute(database);

  await sql`
    create table coding_challenges (
      id uuid primary key,
      course_id uuid not null unique references courses (id) on delete cascade,
      slug text not null unique,
      status text not null default 'draft'
        check (status in ('draft', 'published')),
      definition jsonb not null,
      published_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `.execute(database);

  await sql`
    create table coding_challenge_items (
      assignment_id uuid primary key
        references coding_assignments (id) on delete cascade,
      challenge_id uuid not null
        references coding_challenges (id) on delete cascade,
      phase_key text not null,
      is_check boolean not null default false,
      day smallint,
      position smallint not null,
      pattern_key text not null,
      part_key text,
      stage smallint,
      problem_type text not null
        check (problem_type in ('core', 'real_world', 'interview')),
      hide_pattern boolean not null,
      pick_options jsonb not null default '[]',
      part_one_assignment_id uuid,
      check (is_check = (day is null))
    )
  `.execute(database);
  await sql`
    create index coding_challenge_items_challenge_idx
      on coding_challenge_items (challenge_id)
  `.execute(database);

  await sql`
    create table coding_challenge_enrolments (
      user_id uuid not null references users (id) on delete cascade,
      challenge_id uuid not null
        references coding_challenges (id) on delete cascade,
      phase_key text not null,
      started_on date not null,
      created_at timestamptz not null default now(),
      primary key (user_id, challenge_id, phase_key)
    )
  `.execute(database);

  await sql`
    create table coding_challenge_completions (
      user_id uuid not null references users (id) on delete cascade,
      challenge_id uuid not null
        references coding_challenges (id) on delete cascade,
      phase_key text not null,
      completed_at timestamptz not null,
      primary key (user_id, challenge_id, phase_key)
    )
  `.execute(database);

  await sql`
    create table coding_challenge_mock_starts (
      user_id uuid not null references users (id) on delete cascade,
      challenge_id uuid not null
        references coding_challenges (id) on delete cascade,
      day smallint not null,
      started_at timestamptz not null,
      ends_at timestamptz not null,
      primary key (user_id, challenge_id, day)
    )
  `.execute(database);

  // The learner's first pass our server confirmed after they started, with
  // what it was worth then. Not a points book: the ranking reads these.
  await sql`
    create table coding_challenge_solves (
      user_id uuid not null references users (id) on delete cascade,
      assignment_id uuid not null,
      challenge_id uuid not null
        references coding_challenges (id) on delete cascade,
      submission_id uuid not null,
      difficulty text not null
        check (difficulty in ('easy', 'medium', 'hard')),
      problem_type text not null
        check (problem_type in ('core', 'real_world', 'interview')),
      optimised boolean not null,
      worth integer not null check (worth >= 0),
      day_limit integer not null check (day_limit > 0),
      zero_reason text check (
        zero_reason in ('solution_opened', 'not_server_graded', 'over_time')
      ),
      earned_at timestamptz not null,
      points_date date not null,
      created_at timestamptz not null default clock_timestamp(),
      primary key (user_id, assignment_id),
      check (zero_reason is null or worth = 0)
    )
  `.execute(database);
  await sql`
    create index coding_challenge_solves_challenge_idx
      on coding_challenge_solves (challenge_id, user_id, points_date)
  `.execute(database);
  await sql`
    create index coding_challenge_solves_created_idx
      on coding_challenge_solves (created_at, submission_id)
  `.execute(database);

  await sql`
    create table coding_challenge_picks (
      user_id uuid not null references users (id) on delete cascade,
      assignment_id uuid not null,
      challenge_id uuid not null
        references coding_challenges (id) on delete cascade,
      picked_key text not null,
      right_key text not null,
      correct boolean not null,
      reason text not null,
      locked_at timestamptz not null,
      found_at timestamptz,
      primary key (user_id, assignment_id)
    )
  `.execute(database);
  await sql`
    create index coding_challenge_picks_challenge_idx
      on coding_challenge_picks (challenge_id, user_id)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  for (const table of [
    "coding_challenge_picks",
    "coding_challenge_solves",
    "coding_challenge_mock_starts",
    "coding_challenge_completions",
    "coding_challenge_enrolments",
    "coding_challenge_items",
    "coding_challenges",
  ])
    await sql`drop table if exists ${sql.table(table)}`.execute(database);
  await sql`
    alter table coding_exercise_versions
      drop column if exists slow_solution_files
  `.execute(database);
}
