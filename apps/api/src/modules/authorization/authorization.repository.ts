import { sql } from "kysely";
import type { DatabaseExecutor as Executor } from "@veolms/database";
import type { Permission } from "@veolms/contracts";

export interface PermissionCheckContext {
  userId: string;
  permissionKey: Permission;
  courseId?: string | null;
  /**
   * Leave out roles limited to their holder's own courses (instructor).
   * Set when the course belongs to someone else.
   */
  excludeOwnCoursesOnlyRoles?: boolean;
}

export interface ScopeCheckContext {
  userId: string;
  courseId?: string | null;
  /**
   * Leave out roles limited to their holder's own courses (instructor):
   * what is left is what the user may do on every course.
   */
  excludeOwnCoursesOnlyRoles?: boolean;
}

export interface ResourceScope {
  courseId: string | null;
}

export interface LessonResourceScope extends ResourceScope {
  lessonId: string;
}

/**
 * People who hold `permissionKey` through a role that reaches every course
 * (not an own-courses-only role), e.g. to tell the chat managers about a
 * restriction. A deny on any of their roles leaves them out.
 */
export async function listPlatformPermissionHolders(
  database: Executor,
  permissionKey: string,
  limit = 100,
): Promise<string[]> {
  const result = await sql<{ user_id: string }>`
    with grants as (
      select ur.user_id, rp.effect
      from user_roles ur
      join roles r on r.id = ur.role_id and r.own_courses_only = false
      join role_permissions rp on rp.role_id = ur.role_id
      join permissions p on p.id = rp.permission_id and p.permission_key = ${permissionKey}
      union all
      select ra.user_id, rp.effect
      from role_assignments ra
      join roles r on r.id = ra.role_id and r.own_courses_only = false
      join role_permissions rp on rp.role_id = ra.role_id
      join permissions p on p.id = rp.permission_id and p.permission_key = ${permissionKey}
      where ra.scope_type = 'platform'
        and (ra.expires_at is null or ra.expires_at > current_timestamp)
    )
    select g.user_id from grants g
    join users u on u.id = g.user_id and u.is_deleted = false
    group by g.user_id
    having bool_and(g.effect <> 'deny') and bool_or(g.effect = 'allow')
    limit ${limit}
  `.execute(database);
  return result.rows.map((row) => row.user_id);
}

export async function checkUserPermission(
  database: Executor,
  context: PermissionCheckContext,
): Promise<{ allowed: boolean; reason?: string }> {
  const { userId, permissionKey, courseId, excludeOwnCoursesOnlyRoles } =
    context;

  // Build query to find all applicable role assignments and their effects
  let query = database
    .selectFrom("role_assignments as ra")
    .innerJoin("roles as r", "r.id", "ra.role_id")
    .innerJoin("role_permissions as rp", "rp.role_id", "ra.role_id")
    .innerJoin("permissions as p", "p.id", "rp.permission_id")
    .select(["rp.effect", "ra.scope_type", "ra.course_id"])
    .where("ra.user_id", "=", userId)
    .where("p.permission_key", "=", permissionKey)
    .$if(Boolean(excludeOwnCoursesOnlyRoles), (qb) =>
      qb.where("r.own_courses_only", "=", false),
    )
    .where((eb) =>
      eb.or([
        eb("ra.expires_at", "is", null),
        eb("ra.expires_at", ">", sql<Date>`CURRENT_TIMESTAMP`),
      ]),
    );

  // Filter for matching scope hierarchy:
  // 1. Platform scope always matches
  // 2. Course scope matches if courseId matches
  query = query.where((eb) => {
    const conditions = [eb("ra.scope_type", "=", "platform")];

    if (courseId) {
      conditions.push(
        eb.and([
          eb("ra.scope_type", "=", "course"),
          eb("ra.course_id", "=", courseId),
        ]),
      );
    }

    return eb.or(conditions);
  });

  // Query platform user_roles for platform-scoped role compatibility
  const userRolesQuery = database
    .selectFrom("user_roles as ur")
    .innerJoin("roles as r", "r.id", "ur.role_id")
    .innerJoin("role_permissions as rp", "rp.role_id", "ur.role_id")
    .innerJoin("permissions as p", "p.id", "rp.permission_id")
    .select([
      "rp.effect",
      sql<string>`'platform'`.as("scope_type"),
      sql<string | null>`null`.as("course_id"),
    ])
    .where("ur.user_id", "=", userId)
    .where("p.permission_key", "=", permissionKey)
    .$if(Boolean(excludeOwnCoursesOnlyRoles), (qb) =>
      qb.where("r.own_courses_only", "=", false),
    );

  const [scopedAssignments, directRoleAssignments] = await Promise.all([
    query.execute(),
    userRolesQuery.execute(),
  ]);

  const matchingAssignments = [...scopedAssignments, ...directRoleAssignments];

  if (matchingAssignments.length === 0) {
    return {
      allowed: false,
      reason: "No matching role assignment grants this permission",
    };
  }

  // Explicit deny rule overrides any allow rule
  const hasDeny = matchingAssignments.some((a) => a.effect === "deny");
  if (hasDeny) {
    return { allowed: false, reason: "Permission explicitly denied by policy" };
  }

  const hasAllow = matchingAssignments.some((a) => a.effect === "allow");
  if (hasAllow) {
    return { allowed: true };
  }

  return { allowed: false, reason: "Permission not granted" };
}

export async function getUserEffectivePermissions(
  database: Executor,
  context: ScopeCheckContext,
): Promise<string[]> {
  const { userId, courseId, excludeOwnCoursesOnlyRoles } = context;

  let query = database
    .selectFrom("role_assignments as ra")
    .innerJoin("roles as r", "r.id", "ra.role_id")
    .innerJoin("role_permissions as rp", "rp.role_id", "ra.role_id")
    .innerJoin("permissions as p", "p.id", "rp.permission_id")
    .select(["p.permission_key", "rp.effect"])
    .where("ra.user_id", "=", userId)
    .$if(Boolean(excludeOwnCoursesOnlyRoles), (qb) =>
      qb.where("r.own_courses_only", "=", false),
    )
    .where((eb) =>
      eb.or([
        eb("ra.expires_at", "is", null),
        eb("ra.expires_at", ">", sql<Date>`CURRENT_TIMESTAMP`),
      ]),
    );

  query = query.where((eb) => {
    const conditions = [eb("ra.scope_type", "=", "platform")];

    if (courseId) {
      conditions.push(
        eb.and([
          eb("ra.scope_type", "=", "course"),
          eb("ra.course_id", "=", courseId),
        ]),
      );
    }

    return eb.or(conditions);
  });

  const userRolesQuery = database
    .selectFrom("user_roles as ur")
    .innerJoin("roles as r", "r.id", "ur.role_id")
    .innerJoin("role_permissions as rp", "rp.role_id", "ur.role_id")
    .innerJoin("permissions as p", "p.id", "rp.permission_id")
    .select(["p.permission_key", "rp.effect"])
    .where("ur.user_id", "=", userId)
    .$if(Boolean(excludeOwnCoursesOnlyRoles), (qb) =>
      qb.where("r.own_courses_only", "=", false),
    );

  const [scopedRows, directRows] = await Promise.all([
    query.execute(),
    userRolesQuery.execute(),
  ]);

  const rows = [...scopedRows, ...directRows];

  const deniedKeys = new Set<string>();
  const allowedKeys = new Set<string>();

  for (const row of rows) {
    if (row.effect === "deny") {
      deniedKeys.add(row.permission_key);
    } else if (row.effect === "allow") {
      allowedKeys.add(row.permission_key);
    }
  }

  // Filter out any explicitly denied permissions
  return Array.from(allowedKeys).filter((k) => !deniedKeys.has(k));
}

export async function isFeatureEnabled(
  database: Executor,
  featureKey: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("features")
    .select("enabled")
    .where("feature_key", "=", featureKey)
    .executeTakeFirst();

  return Boolean(row?.enabled ?? true);
}

export async function resolveCourseScope(
  database: Executor,
  courseIdOrSlug: string,
): Promise<ResourceScope | null> {
  // Check UUID vs Slug
  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      courseIdOrSlug,
    );

  let query = database.selectFrom("courses").select(["id"]);

  if (isUuid) {
    query = query.where("id", "=", courseIdOrSlug);
  } else {
    query = query.where("slug", "=", courseIdOrSlug);
  }

  const course = await query.executeTakeFirst();
  if (!course) return null;

  return {
    courseId: course.id,
  };
}

export async function resolveLessonScope(
  database: Executor,
  lessonId: string,
): Promise<LessonResourceScope | null> {
  const row = await database
    .selectFrom("course_lessons as cl")
    .select(["cl.id as lesson_id", "cl.course_id"])
    .where("cl.id", "=", lessonId)
    .executeTakeFirst();

  if (!row) return null;

  return {
    lessonId: row.lesson_id,
    courseId: row.course_id,
  };
}

export async function resolveSectionScope(
  database: Executor,
  sectionId: string,
): Promise<ResourceScope | null> {
  const row = await database
    .selectFrom("course_sections as cs")
    .select(["cs.course_id"])
    .where("cs.id", "=", sectionId)
    .executeTakeFirst();

  if (!row) return null;

  return {
    courseId: row.course_id,
  };
}

/**
 * Every role the user holds, wherever it applies: role assignments (platform
 * or one course, possibly expiring) and platform roles. Expired assignments
 * are included; whoever evaluates them compares `expires_at` with the time
 * of the check. See permission-cache.ts.
 */
/**
 * Names of the roles a user holds platform-wide (both role tables, live
 * grants only), for rules written against role names.
 */
export async function listPlatformRoleNames(
  database: Executor,
  userId: string,
): Promise<string[]> {
  const rows = await database
    .selectFrom("user_roles")
    .innerJoin("roles", "roles.id", "user_roles.role_id")
    .select("roles.name")
    .where("user_roles.user_id", "=", userId)
    .union((eb) =>
      eb
        .selectFrom("role_assignments")
        .innerJoin("roles", "roles.id", "role_assignments.role_id")
        .select("roles.name")
        .where("role_assignments.user_id", "=", userId)
        .where("role_assignments.scope_type", "=", "platform")
        .where((inner) =>
          inner.or([
            inner("role_assignments.expires_at", "is", null),
            inner("role_assignments.expires_at", ">", new Date()),
          ]),
        ),
    )
    .execute();
  return rows.map((row) => row.name);
}

export async function listUserRoleHoldings(
  database: Executor,
  userId: string,
): Promise<
  Array<{
    role_id: string;
    scope_type: string;
    course_id: string | null;
    expires_at: Date | null;
  }>
> {
  const [assignments, platformRoles] = await Promise.all([
    database
      .selectFrom("role_assignments")
      .select(["role_id", "scope_type", "course_id", "expires_at"])
      .where("user_id", "=", userId)
      .execute(),
    database
      .selectFrom("user_roles")
      .select("role_id")
      .where("user_id", "=", userId)
      .execute(),
  ]);
  return [
    ...assignments,
    ...platformRoles.map(({ role_id }) => ({
      role_id,
      scope_type: "platform",
      course_id: null,
      expires_at: null,
    })),
  ];
}

/**
 * People whose platform roles allow a permission and none deny it: who to
 * tell about something only that permission's holders act on.
 */
export async function listPlatformPermissionHolderIds(
  database: Executor,
  permissionKey: string,
): Promise<string[]> {
  const rows = await sql<{ user_id: string }>`
    with holdings as (
      select user_id, role_id from user_roles
      union
      select user_id, role_id from role_assignments
      where scope_type = 'platform'
        and (expires_at is null or expires_at > now())
    ),
    rules as (
      select h.user_id, rp.effect
      from holdings h
      join role_permissions rp on rp.role_id = h.role_id
      join permissions p on p.id = rp.permission_id
      where p.permission_key = ${permissionKey}
    )
    select distinct r.user_id
    from rules r
    join users u on u.id = r.user_id and u.is_deleted = false
    where r.effect = 'allow'
      and not exists (
        select 1 from rules d where d.user_id = r.user_id and d.effect = 'deny'
      )
  `.execute(database);
  return rows.rows.map((row) => row.user_id);
}

/** Every role with the permissions it allows or denies. */
export async function listRolePermissionRules(database: Executor) {
  return await database
    .selectFrom("roles as r")
    .leftJoin("role_permissions as rp", "rp.role_id", "r.id")
    .leftJoin("permissions as p", "p.id", "rp.permission_id")
    .select([
      "r.id as role_id",
      "r.own_courses_only",
      "p.permission_key",
      "rp.effect",
    ])
    .execute();
}

/** Every feature flag that has a row, with whether it is on. */
export async function listFeatureFlags(database: Executor) {
  return await database
    .selectFrom("features")
    .select(["feature_key", "enabled"])
    .execute();
}
