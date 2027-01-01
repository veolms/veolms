import type {
  SupportDeveloperTask,
  TaskSupportTicket,
} from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely, Transaction } from "kysely";

import { createOutboxService } from "../../events/outbox.service.ts";
import { httpError } from "../../lib/errors.ts";
import {
  hasAcademyPermission,
  listPlatformPermissionHolders,
} from "../authorization/index.ts";
import { createTasksAccess } from "../tasks/tasks.access.ts";
import type { TasksService } from "../tasks/tasks.service.ts";
import { areaPeople } from "./support-routing.ts";
import { insertEvent } from "./support-staff.repository.ts";

/**
 * A support ticket and the developer task made from it know of each other.
 * Each side shows the other only to who may open it, and nothing of what the
 * learner wrote is copied into the task: its people may not be support's.
 */

const outbox = createOutboxService();

const pathOf = (ticket: { id: string; kind: string }) =>
  ticket.kind === "feedback"
    ? `/support-inbox/feedback?ticket=${ticket.id}`
    : `/support-inbox?ticket=${ticket.id}`;

/** The task as the ticket shows it. */
export async function developerTaskOf(
  database: DatabaseExecutor,
  viewerId: string,
  taskId: string | null,
): Promise<SupportDeveloperTask | null> {
  if (!taskId) return null;
  const task = await database
    .selectFrom("tasks")
    .select([
      "id",
      "title",
      "status",
      "assignee_id",
      "created_by",
      "assigned_by",
      "forwarded_by",
    ])
    .where("id", "=", taskId)
    .executeTakeFirst();
  if (!task) return null;
  const { status } = task;
  // They still see that there is one: a second is not needed.
  return (await createTasksAccess(database).canSee(viewerId, task))
    ? { status, title: task.title, path: `/tasks/${task.id}` }
    : { status, title: null, path: null };
}

/** The ticket a task was made from, for support people only. */
export async function ticketOfTask(
  database: DatabaseExecutor,
  viewerId: string,
  taskId: string,
): Promise<TaskSupportTicket | null> {
  const ticket = await database
    .selectFrom("support_tickets")
    .select(["id", "number", "kind"])
    .where("developer_task_id", "=", taskId)
    .executeTakeFirst();
  if (
    !ticket ||
    !(await hasAcademyPermission(database, viewerId, "support.read"))
  )
    return null;
  return { number: Number(ticket.number), path: pathOf(ticket) };
}

/**
 * The task is done: whoever has the ticket hears it, or the admins when
 * nobody who can answer has it. The learner is not written to, and the
 * ticket stays as it is. Answers who was told.
 */
export async function tellTicketOwner(
  trx: Transaction<Database>,
  done: {
    taskId: string;
    /** The entry of this change in the task's log. */
    eventId: string;
    actorId: string;
    actorName: string;
  },
): Promise<string[]> {
  const ticket = await trx
    .selectFrom("support_tickets")
    .select(["id", "number", "kind", "status", "assignee_id"])
    .where("developer_task_id", "=", done.taskId)
    // Who has it does not change until this is saved. The task is locked
    // before its ticket, as when a task is deleted.
    .forShare()
    .executeTakeFirst();
  // The learner has their answer already.
  if (!ticket || ticket.status === "resolved") return [];
  const people =
    ticket.assignee_id &&
    (await hasAcademyPermission(trx, ticket.assignee_id, "support.manage"))
      ? [ticket.assignee_id]
      : await listPlatformPermissionHolders(
          trx,
          "platform.settings.update",
          200,
        );
  const told = people.filter((id) => id !== done.actorId);
  for (const recipientUserId of told) {
    await outbox.publish(trx, {
      type: "support.task_done",
      version: 1,
      dedupeKey: `support.task_done:${done.eventId}:${recipientUserId}`,
      occurredAt: new Date(),
      payload: {
        recipientUserId,
        ticketNumber: Number(ticket.number),
        // Its own title may be more than they may read of the task.
        taskTitle: `Support ticket #${ticket.number}`,
        actorName: done.actorName.slice(0, 255) || "Someone",
        deepLink: pathOf(ticket),
      },
    });
  }
  return told;
}

/** "Make developer task" on a ticket: a second press answers the first. */
export function createDeveloperTasks({
  database,
  tasks,
}: {
  database: Kysely<Database>;
  tasks: Pick<TasksService, "createIn" | "assignable" | "leastBusy">;
}) {
  /** Who has bugs now, or the backup; null when neither is there. */
  async function developer(): Promise<string | null> {
    const { there } = await areaPeople(database, "bug");
    const team = await tasks.assignable(there.map(({ id }) => id));
    const able = there.filter(({ id }) => team.some((one) => one.id === id));
    const owners = able.filter(({ backup }) => !backup);
    return await tasks.leastBusy(
      (owners.length > 0 ? owners : able).map(({ id }) => id),
    );
  }

  return async function make(userId: string, ticketId: string) {
    if (!(await hasAcademyPermission(database, userId, "support.read"))) {
      throw httpError(403, "FORBIDDEN", "Only support staff can do this.");
    }
    const assigneeId = await developer();
    await database.transaction().execute(async (trx) => {
      const ticket = await trx
        .selectFrom("support_tickets")
        .select(["number", "priority", "developer_task_id"])
        .where("id", "=", ticketId)
        .forUpdate()
        .executeTakeFirst();
      if (!ticket) {
        throw httpError(
          404,
          "SUPPORT_TICKET_NOT_FOUND",
          "We couldn't find this.",
        );
      }
      if (ticket.developer_task_id) return;
      const taskId = await tasks.createIn(trx, userId, {
        title: `Support ticket #${ticket.number}`,
        description: `Made from support ticket #${ticket.number}. What was reported is on the ticket.`,
        priority: ticket.priority ?? "medium",
        category: "bug",
        dueOn: null,
        assigneeId,
        nobodyThere: assigneeId === null,
      });
      await trx
        .updateTable("support_tickets")
        .set({ developer_task_id: taskId })
        .where("id", "=", ticketId)
        .execute();
      await insertEvent(trx, {
        ticketId,
        actorId: userId,
        type: "developer_task_made",
        data: { to: taskId },
      });
    });
  };
}
