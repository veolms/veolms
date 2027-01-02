import { isTeamMember, type DatabaseExecutor } from "@veolms/database";

/**
 * Having created a course counts only while its creator is on the team: an
 * instructor taken off it (left with the student role) used to keep
 * moderating, managing and playing their courses by authorship alone.
 */

/** Whether `roles` hold a team role: any role but student. */
export function holdsTeamRoleIn(
  roles: readonly string[] | null | undefined,
): boolean {
  return Boolean(
    roles?.some((role) => role.trim().toLowerCase() !== "student"),
  );
}

/**
 * Whether the viewer acts as the course's creator: they created it and are
 * on the team now. Without the viewer's roles, the answer is no; callers
 * that do not have them ask `actsAsCourseCreatorIn`.
 */
export function actsAsCourseCreator(
  course: { creator_id: string | null },
  viewer: { id: string; roles?: readonly string[] | null } | null | undefined,
): boolean {
  return (
    Boolean(viewer) &&
    course.creator_id !== null &&
    course.creator_id === viewer!.id &&
    holdsTeamRoleIn(viewer!.roles)
  );
}

/** `actsAsCourseCreator`, reading the roles when the caller has none. */
export async function actsAsCourseCreatorIn(
  database: DatabaseExecutor,
  course: { creator_id: string | null },
  userId: string | null | undefined,
  roles?: readonly string[] | null,
): Promise<boolean> {
  if (!userId || course.creator_id === null || course.creator_id !== userId) {
    return false;
  }
  if (roles) return holdsTeamRoleIn(roles);
  return await isTeamMember(database, userId);
}
