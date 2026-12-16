import { sql, type Kysely } from "kysely";

/**
 * TA (teacher assistant) accounts (TA_ROLE_PLAN.md, 8 Dec 2026).
 *
 * - Permissions `learning.browse` (open every published course without
 *   buying it, never drafts) and `discussion.respond` (see and answer every
 *   learner's discussion posts in published courses). Ids as in
 *   20261110110000: the preferred one, else a random one when it is taken.
 * - The built-in role "TA" holding those two. An academy that already made
 *   a custom role of that name keeps it, renamed "TA (custom)".
 * - `ta_accounts`: which accounts are TA accounts, and the learner account
 *   ("main") their sign-in codes go to, by chat.
 * - `staff_audit_events`: what a TA did, and what admins changed about it.
 * - The notices sender: the user row the academy's notices chat writes as
 *   (no email, no phone, no roles: it can never sign in). It starts with
 *   the academy's name and logo.
 *
 * Kept equal to `ROLE_CAPABILITY_MAPPINGS.ta` in the seed by hand.
 */
const ROLE_ID = "00000000-0000-4000-8000-00000000000b";
const ROLE_NAME = "TA";
const ROLE_DESCRIPTION =
  "Teacher assistant: learns every published course and answers learners' discussions";
const NOTICES_USER_ID = "00000000-0000-4000-a000-000000000100";

const taPermissions = [
  { key: "learning.browse", id: "00000000-0000-4000-b000-000000000090" },
  { key: "discussion.respond", id: "00000000-0000-4000-b000-000000000091" },
] as const;

export async function up(database: Kysely<unknown>): Promise<void> {
  for (const permission of taPermissions) {
    await sql`
      insert into permissions (id, permission_key, domain, description)
      select
        case
          when exists (select 1 from permissions where id = ${permission.id}::uuid)
            then gen_random_uuid()
          else ${permission.id}::uuid
        end,
        ${permission.key},
        ${permission.key.split(".")[0]!},
        ${`Permission to perform ${permission.key}`}
      on conflict (permission_key) do nothing
    `.execute(database);
    // Admins hold every permission.
    await sql`
      insert into role_permissions (role_id, permission_id, effect)
      select roles.id, permissions.id, 'allow'
      from roles
      join permissions on permissions.permission_key = ${permission.key}
      where roles.name = 'admin'
      on conflict (role_id, permission_id) do update set effect = 'allow'
    `.execute(database);
  }

  await sql`
    update roles set name = 'TA (custom)', updated_at = now()
    where lower(name) = lower(${ROLE_NAME}) and id <> ${ROLE_ID}::uuid
  `.execute(database);

  await sql`
    insert into roles (id, name, description, is_system, own_courses_only)
    values (${ROLE_ID}::uuid, ${ROLE_NAME}, ${ROLE_DESCRIPTION}, true, false)
    on conflict (id) do update set
      name = excluded.name,
      description = excluded.description,
      is_system = true,
      own_courses_only = false,
      updated_at = now()
  `.execute(database);

  await sql`
    insert into role_permissions (role_id, permission_id, effect)
    select ${ROLE_ID}::uuid, permissions.id, 'allow'
    from permissions
    where permissions.permission_key in ('learning.browse', 'discussion.respond')
    on conflict (role_id, permission_id) do update set effect = 'allow'
  `.execute(database);

  await sql`
    create table if not exists ta_accounts (
      user_id uuid primary key references users(id) on delete cascade,
      main_user_id uuid references users(id) on delete set null,
      status varchar(16) not null default 'active',
      created_by uuid references users(id) on delete set null,
      -- The chat message holding the newest sign-in code, to mark it
      -- "replaced" or "used" later.
      last_code_room_id uuid,
      last_code_seq bigint,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint ta_accounts_status_valid check (status in ('active', 'suspended')),
      constraint ta_accounts_not_self check (main_user_id is null or main_user_id <> user_id)
    )
  `.execute(database);
  // One TA account per learner.
  await sql`
    create unique index if not exists ta_accounts_main_user_unique
      on ta_accounts (main_user_id) where main_user_id is not null
  `.execute(database);

  await sql`
    create table if not exists staff_audit_events (
      id uuid primary key default gen_random_uuid(),
      subject_user_id uuid not null references users(id) on delete cascade,
      actor_user_id uuid references users(id) on delete set null,
      action varchar(64) not null,
      target_type varchar(32),
      target_id varchar(64),
      details jsonb not null default '{}'::jsonb,
      ip_address varchar(64),
      user_agent varchar(400),
      created_at timestamptz not null default now()
    )
  `.execute(database);
  await sql`
    create index if not exists staff_audit_events_subject_created
      on staff_audit_events (subject_user_id, created_at desc)
  `.execute(database);

  // The notices sender, named and pictured like the academy. The username
  // must be free: a person may already use "notices".
  await sql`
    insert into users (id, email, phone_no, username, display_name, avatar_data_url)
    select
      ${NOTICES_USER_ID}::uuid, null, null,
      case
        when exists (select 1 from users where lower(username) = 'academy-notices')
          then 'academy-notices-' || substr(md5(random()::text), 1, 6)
        else 'academy-notices'
      end,
      coalesce((select name from academy order by created_at limit 1), 'Notices'),
      (select logo_url from academy order by created_at limit 1)
    on conflict (id) do nothing
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists staff_audit_events`.execute(database);
  await sql`drop table if exists ta_accounts`.execute(database);
  await sql`
    update roles set is_system = false, updated_at = now()
    where id = ${ROLE_ID}::uuid
  `.execute(database);
}
