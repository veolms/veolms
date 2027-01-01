import type { DatabaseExecutor } from "@veolms/database";

import {
  hasAcademyPermission,
  listPlatformRoleNames,
} from "../authorization/index.ts";

/** The people on a task, as the rules below need them. */
export interface TaskParties {
  assignee_id: string | null;
  created_by: string | null;
  assigned_by: string | null;
  forwarded_by: string | null;
}

/**
 * Who may do what with tasks (TASK_MODULE_PLAN.md 3.5):
 *
 * - Anyone on the team (any platform role but student) can make tasks and
 *   be given them.
 * - A person sees the tasks they own, made, gave or forwarded. `tasks.read`
 *   sees everyone's; `tasks.manage` also changes, gives and forwards any.
 * - The assignee or the maker changes and forwards their own task.
 */
export function createTasksAccess(database: DatabaseExecutor) {
  async function canManage(userId: string) {
    return await hasAcademyPermission(database, userId, "tasks.manage");
  }

  async function canReadAll(userId: string) {
    return (
      (await hasAcademyPermission(database, userId, "tasks.read")) ||
      (await canManage(userId))
    );
  }

  async function isTeamMember(userId: string) {
    if (await canReadAll(userId)) return true;
    return (await listPlatformRoleNames(database, userId)).some(
      (role) => role !== "student",
    );
  }

  function isOwner(userId: string, task: TaskParties) {
    return task.assignee_id === userId || task.created_by === userId;
  }

  function isInvolved(userId: string, task: TaskParties) {
    return (
      isOwner(userId, task) ||
      task.assigned_by === userId ||
      task.forwarded_by === userId
    );
  }

  /**
   * Who may open a task: staff who read all, or somebody on it who is still
   * on the team.
   */
  async function canSee(userId: string, task: TaskParties) {
    return (
      (await canReadAll(userId)) ||
      (isInvolved(userId, task) && (await isTeamMember(userId)))
    );
  }

  return { canManage, canReadAll, isTeamMember, isOwner, isInvolved, canSee };
}

export type TasksAccess = ReturnType<typeof createTasksAccess>;
