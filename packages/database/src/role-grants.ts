import { sql, type RawBuilder } from "kysely";
import type { DatabaseExecutor } from "./schema/index.ts";

/**
 * Platform-wide role grants. `role_assignments` is what grants access;
 * `user_roles` is still read by the older role-name checks, so until those
 * are gone every write goes to both tables. Use these instead of writing
 * either table directly.
 */

export async function grantPlatformRole(
  database: DatabaseExecutor,
  grant: { userId: string; roleId: string; createdBy?: string | null },
): Promise<void> {
  // A learner has no second sign-in step. With the first team role, their
  // sessions stay signed in but owe it: one opened before (a stolen one
  // included) would otherwise act for the team without it. Here, so that
  // every way of giving a role does it.
  await sql`
    update sessions set mfa_verified = false
    where user_id = ${grant.userId}::uuid
      and mfa_verified
      and exists (
        select 1 from roles
        where roles.id = ${grant.roleId}::uuid
          and lower(roles.name) <> 'student'
      )
      and not ${holdsTeamRole(sql`${grant.userId}::uuid`)}
  `.execute(database);

  await database
    .insertInto("user_roles")
    .values({ user_id: grant.userId, role_id: grant.roleId })
    .onConflict((conflict) => conflict.doNothing())
    .execute();

  await sql`
    insert into role_assignments (id, user_id, role_id, scope_type, course_id, created_by)
    values (
      ${crypto.randomUUID()}::uuid,
      ${grant.userId}::uuid,
      ${grant.roleId}::uuid,
      'platform',
      null,
      ${grant.createdBy ?? null}::uuid
    )
    on conflict (user_id, role_id) where scope_type = 'platform' do nothing
  `.execute(database);
}

export async function revokePlatformRole(
  database: DatabaseExecutor,
  revoke: { userId: string; roleId: string },
): Promise<void> {
  await database
    .deleteFrom("user_roles")
    .where("user_id", "=", revoke.userId)
    .where("role_id", "=", revoke.roleId)
    .execute();

  await database
    .deleteFrom("role_assignments")
    .where("user_id", "=", revoke.userId)
    .where("role_id", "=", revoke.roleId)
    .where("scope_type", "=", "platform")
    .execute();
}

/**
 * SQL: whether the user (an expression giving their id, such as
 * `sql.ref("courses.creator_id")`) holds a team role now, any role but
 * student, from either role table. Having created a course gives nobody a
 * say over it once they are off the team: the creator checks ask this too.
 */
export function holdsTeamRole(
  userId: RawBuilder<unknown>,
): RawBuilder<boolean> {
  return sql<boolean>`(
    exists (
      select 1 from user_roles as team_ur
      join roles as team_ur_role on team_ur_role.id = team_ur.role_id
      where team_ur.user_id = ${userId}
        and lower(team_ur_role.name) <> 'student'
    )
    or exists (
      select 1 from role_assignments as team_ra
      join roles as team_ra_role on team_ra_role.id = team_ra.role_id
      where team_ra.user_id = ${userId}
        and team_ra.scope_type = 'platform'
        and (team_ra.expires_at is null or team_ra.expires_at > now())
        and lower(team_ra_role.name) <> 'student'
    )
  )`;
}

/**
 * SQL: a course's creator id while they are on the team, null otherwise.
 * `column` names the creator column, such as "c.creator_id".
 */
export function teamCreatorId(column: string): RawBuilder<string | null> {
  const ref = sql.ref(column);
  return sql<string | null>`(case when ${holdsTeamRole(ref)} then ${ref} end)`;
}

/** Whether the user holds a team role now (see `holdsTeamRole`). */
export async function isTeamMember(
  database: DatabaseExecutor,
  userId: string,
): Promise<boolean> {
  const result = await sql<{ member: boolean }>`
    select ${holdsTeamRole(sql`${userId}::uuid`)} as member
  `.execute(database);
  return Boolean(result.rows[0]?.member);
}
