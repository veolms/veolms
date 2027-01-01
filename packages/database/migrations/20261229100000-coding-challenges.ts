import { sql, type Kysely } from "kysely";

/**
 * Coding challenges: a layer on one course that gives its labs days,
 * patterns and project parts.
 *
 * - `coding_challenges`: the file staff import, and whether it is published.
 * - `coding_challenge_items`: which lab is which item; rebuilt on import.
 * - Everything a learner does (`_enrolments`, `_completions`,
 *   `_mock_starts`, `_solves`, `_picks`) stays through an import. Solves and
 *   picks therefore name their lab without a foreign key: they outlive it.
 * - `coding_exercise_versions.slow_solution_files`: the slow answer a lab
 *   with generated inputs needs to be published.
 * - `coding_quick_checks`: a learner's tries at the check that opens Day 1
 *   without the course before it. `questions` holds what was drawn, so an
 *   import that changes the pool does not change a check in progress.
 *   `finished_zone` is the learner's time zone when they ended it: the next
 *   try opens on the day after, there, whatever zone they choose later.
 * - `learning_threads.question_assignment_id`: a discussion of one lab.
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

  // The learner's first pass our server confirmed after they started. Facts
  // only: the ranking reads these and pays by its own rules.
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
      zero_reason text check (
        zero_reason in ('solution_opened', 'not_server_graded', 'over_time')
      ),
      earned_at timestamptz not null,
      created_at timestamptz not null default clock_timestamp(),
      primary key (user_id, assignment_id)
    )
  `.execute(database);
  await sql`
    create index coding_challenge_solves_challenge_idx
      on coding_challenge_solves (challenge_id, user_id)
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

  await sql`
    create table coding_quick_checks (
      id uuid primary key,
      user_id uuid not null references users (id) on delete cascade,
      challenge_id uuid not null
        references coding_challenges (id) on delete cascade,
      questions jsonb not null,
      started_at timestamptz not null,
      finished_at timestamptz,
      finished_zone text,
      passed boolean not null default false,
      check (not passed or finished_at is not null)
    )
  `.execute(database);
  await sql`
    create unique index coding_quick_checks_running_idx
      on coding_quick_checks (user_id, challenge_id)
      where finished_at is null
  `.execute(database);
  await sql`
    create index coding_quick_checks_learner_idx
      on coding_quick_checks (user_id, challenge_id, started_at)
  `.execute(database);

  await sql`
    alter table learning_threads
      add column question_assignment_id uuid
        references coding_assignments (id) on delete cascade
  `.execute(database);
  await sql`
    create index learning_threads_question_idx
      on learning_threads (question_assignment_id, created_at)
      where question_assignment_id is not null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  // Its posts would otherwise turn up among the lesson's own.
  await sql`
    delete from learning_threads where question_assignment_id is not null
  `.execute(database);
  await sql`
    alter table learning_threads drop column question_assignment_id
  `.execute(database);
  for (const table of [
    "coding_quick_checks",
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
