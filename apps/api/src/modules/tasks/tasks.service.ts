import {
  TASKS_PAGE_SIZE,
  type TaskCommentRequest,
  type TaskCreateRequest,
  type TaskDetailResponse,
  type TaskForwardRequest,
  type TaskListQuery,
  type TaskListResponse,
  type TaskPriority,
  type TaskStatsResponse,
  type TaskStatus,
  type TaskTeamResponse,
  type TaskUpdateRequest,
} from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";

import { httpError } from "../../lib/errors.ts";
import { markdownToPlainText, snippetFrom } from "../support/support.text.ts";
import { createTasksAccess } from "./tasks.access.ts";
import { assertRealDay, indiaClock } from "./tasks.dates.ts";
import {
  STATUS_WORDS,
  peopleIn,
  peopleMap,
  presentAttachment,
  presentComment,
  presentEvent,
  presentPerson,
  presentSummary,
  stuckBefore,
  type PeopleById,
} from "./tasks.presenters.ts";
import * as repository from "./tasks.repository.ts";

const notFound = () =>
  httpError(404, "TASK_NOT_FOUND", "We couldn't find this task.");
const forbidden = () =>
  httpError(403, "TASK_FORBIDDEN", "You can't do that with this task.");

/** The cursor is the offset of the next page (see `listTasks`). */
function decodeOffset(cursor: string | undefined): number {
  return cursor && /^\d{1,9}$/.test(cursor) ? Number(cursor) : 0;
}

const PRIORITY_WORDS: Record<TaskPriority, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

/**
 * Tasks (TASK_MODULE_PLAN.md): make, list, change, forward and discuss a
 * task. A task is its own record; who may see and change it is in
 * `tasks.access.ts`.
 */
export function createTasksService({
  database,
}: {
  database: Kysely<Database>;
}) {
  const access = createTasksAccess(database);

  async function peopleFor(
    db: DatabaseExecutor,
    ids: readonly (string | null)[],
  ): Promise<PeopleById> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    return peopleMap(await repository.getPeople(db, wanted));
  }

  /** The task, if the viewer may see it; "not found" for anyone else. */
  async function loadVisible(
    db: DatabaseExecutor,
    viewerId: string,
    taskId: string,
    options: { forUpdate?: boolean } = {},
  ) {
    const task = await repository.findTask(db, taskId, options);
    if (!task) throw notFound();
    if (
      !access.isInvolved(viewerId, task) &&
      !(await access.canReadAll(viewerId))
    ) {
      throw notFound();
    }
    return task;
  }

  /** The assignee must be on the team (or nobody). */
  async function assertAssignable(assigneeId: string | null | undefined) {
    if (!assigneeId) return;
    if (!(await access.isTeamMember(assigneeId))) {
      throw httpError(
        400,
        "TASK_ASSIGNEE_NOT_TEAM",
        "Tasks can only be given to people on the team.",
      );
    }
  }

  async function powers(
    viewerId: string,
    task: Parameters<typeof access.isOwner>[1],
  ) {
    const manage = await access.canManage(viewerId);
    const owner = access.isOwner(viewerId, task);
    return {
      canManage: manage,
      canChange: manage || owner,
      canForward: manage || owner,
    };
  }

  async function detail(
    viewerId: string,
    taskId: string,
  ): Promise<TaskDetailResponse> {
    const task = await loadVisible(database, viewerId, taskId);
    const [events, comments, attachments, can] = await Promise.all([
      repository.listEvents(database, taskId),
      repository.listComments(database, taskId),
      repository.listAttachments(database, taskId),
      powers(viewerId, task),
    ]);
    const people = await peopleFor(database, [
      ...peopleIn([task]),
      ...events.map((event) => event.actor_id),
      ...comments.map((comment) => comment.author_id),
    ]);
    const roomTitles = task.source_room_id
      ? await repository.listRoomTitles(database, viewerId, [
          task.source_room_id,
        ])
      : new Map<string, string>();
    const byComment = new Map<string, ReturnType<typeof presentAttachment>[]>();
    for (const row of attachments) {
      if (!row.comment_id) continue;
      const list = byComment.get(row.comment_id) ?? [];
      list.push(presentAttachment(row));
      byComment.set(row.comment_id, list);
    }
    return {
      task: presentSummary(task, people, roomTitles),
      description: task.description,
      attachments: attachments
        .filter((row) => !row.comment_id)
        .map(presentAttachment),
      comments: comments.map((comment) =>
        presentComment(
          comment,
          people,
          byComment.get(comment.id) ?? [],
          can.canManage || comment.author_id === viewerId,
        ),
      ),
      events: events.map((event) => presentEvent(event, people)),
      canChange: can.canChange,
      canForward: can.canForward,
      canManage: can.canManage,
    };
  }

  async function create(
    userId: string,
    body: TaskCreateRequest,
  ): Promise<TaskDetailResponse> {
    if (!(await access.isTeamMember(userId))) throw forbidden();
    assertRealDay(body.dueOn);
    // Left out: the maker. Null: nobody.
    const assigneeId = body.assigneeId === undefined ? userId : body.assigneeId;
    await assertAssignable(assigneeId);
    const description = body.description?.trim() ?? "";
    const taskId = await database.transaction().execute(async (trx) => {
      const created = await repository.insertTask(trx, {
        title: body.title,
        description,
        plainText: markdownToPlainText(description),
        priority: body.priority ?? "medium",
        dueOn: body.dueOn ?? null,
        assigneeId,
        createdBy: userId,
        sourceKind: "manual",
      });
      const id = String(created.id);
      await repository.addEvent(trx, {
        taskId: id,
        actorId: userId,
        kind: "created",
        to: body.title,
      });
      if (assigneeId && assigneeId !== userId) {
        const people = await peopleFor(trx, [assigneeId]);
        await repository.addEvent(trx, {
          taskId: id,
          actorId: userId,
          kind: "assigned",
          to: people.get(assigneeId)?.name ?? null,
        });
      }
      return id;
    });
    return await detail(userId, taskId);
  }

  async function list(
    userId: string,
    query: TaskListQuery,
  ): Promise<TaskListResponse> {
    if (query.scope === "team" && !(await access.canReadAll(userId))) {
      throw forbidden();
    }
    const now = new Date();
    const offset = decodeOffset(query.cursor);
    const limit = query.limit ?? TASKS_PAGE_SIZE;
    const rows = await repository.listTasks(
      database,
      {
        viewerId: userId,
        scope: query.scope,
        status: query.status,
        assignee: query.assignee === "me" ? userId : query.assignee,
        creatorId: query.creator,
        priority: query.priority,
        roomId: query.roomId,
        overdueBefore: query.overdue ? indiaClock(now).date : undefined,
        stuckBefore: query.stuck ? stuckBefore(now) : undefined,
        search: query.search || undefined,
      },
      query.sort,
      offset,
      limit,
    );
    const page = rows.slice(0, limit);
    const [people, roomTitles] = await Promise.all([
      peopleFor(database, peopleIn(page)),
      repository.listRoomTitles(database, userId, [
        ...new Set(
          page
            .map((row) => row.source_room_id)
            .filter((id): id is string => Boolean(id)),
        ),
      ]),
    ]);
    return {
      items: page.map((row) => presentSummary(row, people, roomTitles, now)),
      nextCursor: rows.length > limit ? String(offset + limit) : null,
    };
  }

  async function stats(
    userId: string,
    scope: TaskListQuery["scope"],
    roomId?: string,
  ): Promise<TaskStatsResponse> {
    if (scope === "team" && !(await access.canReadAll(userId))) {
      throw forbidden();
    }
    const now = new Date();
    const today = indiaClock(now).date;
    const stuck = stuckBefore(now);
    const counts = await repository.countTasks(
      database,
      { viewerId: userId, scope, roomId },
      today,
      stuck,
    );
    if (scope !== "team" || roomId) return counts;
    const perPerson = await repository.countOpenTasksByPerson(
      database,
      today,
      stuck,
    );
    const people = await peopleFor(
      database,
      perPerson.map((row) => row.assignee_id),
    );
    return {
      ...counts,
      people: perPerson.flatMap((row) => {
        const person = row.assignee_id
          ? people.get(row.assignee_id)
          : undefined;
        return person
          ? [
              {
                person,
                todo: row.todo,
                doing: row.doing,
                overdue: row.overdue,
                stuck: row.stuck,
              },
            ]
          : [];
      }),
    };
  }

  /** Change a task by its number; giving it to someone else is a forward. */
  async function update(
    userId: string,
    taskId: string,
    body: TaskUpdateRequest,
  ): Promise<TaskDetailResponse> {
    assertRealDay(body.dueOn);
    await assertAssignable(body.assigneeId);
    await database.transaction().execute(async (trx) => {
      const task = await loadVisible(trx, userId, taskId, { forUpdate: true });
      const can = await powers(userId, task);
      if (!can.canChange) throw forbidden();
      if (body.assigneeId !== undefined && !can.canManage) throw forbidden();

      const patch: repository.TaskPatch = {};
      const events: Parameters<typeof repository.addEvent>[1][] = [];
      const log = (
        kind: Parameters<typeof repository.addEvent>[1]["kind"],
        from: string | null,
        to: string | null,
      ) => events.push({ taskId, actorId: userId, kind, from, to });

      if (body.status !== undefined && body.status !== task.status) {
        patch.status = body.status;
        patch.statusChangedBy = userId;
        log(
          "status",
          STATUS_WORDS[task.status],
          STATUS_WORDS[body.status as TaskStatus],
        );
      }
      if (body.title !== undefined && body.title !== task.title) {
        patch.title = body.title;
        log("title", task.title, body.title);
      }
      if (
        body.description !== undefined &&
        body.description !== task.description
      ) {
        patch.description = body.description;
        patch.plainText = markdownToPlainText(body.description);
        log("description", null, null);
      }
      if (body.dueOn !== undefined) {
        const was = task.due_on ? String(task.due_on).slice(0, 10) : null;
        if (body.dueOn !== was) {
          patch.dueOn = body.dueOn;
          log("due", was, body.dueOn);
        }
      }
      if (body.priority !== undefined && body.priority !== task.priority) {
        patch.priority = body.priority;
        log(
          "priority",
          PRIORITY_WORDS[task.priority],
          PRIORITY_WORDS[body.priority],
        );
      }
      if (
        body.assigneeId !== undefined &&
        body.assigneeId !== task.assignee_id
      ) {
        patch.assignee = { id: body.assigneeId, by: userId };
        const people = await peopleFor(trx, [
          task.assignee_id,
          body.assigneeId,
        ]);
        log(
          "assigned",
          task.assignee_id
            ? (people.get(task.assignee_id)?.name ?? null)
            : null,
          body.assigneeId ? (people.get(body.assigneeId)?.name ?? null) : null,
        );
      }
      if (events.length === 0) return;
      await repository.updateTask(trx, taskId, patch);
      for (const event of events) await repository.addEvent(trx, event);
    });
    return await detail(userId, taskId);
  }

  /**
   * Forward a task: it moves to this person and the previous assignee keeps
   * tracking it (it stays in their "Given by me"). A task manager forwards
   * any task; a member forwards their own.
   */
  async function forward(
    userId: string,
    taskId: string,
    body: TaskForwardRequest,
  ): Promise<TaskDetailResponse> {
    await assertAssignable(body.assigneeId);
    await database.transaction().execute(async (trx) => {
      const task = await loadVisible(trx, userId, taskId, { forUpdate: true });
      const can = await powers(userId, task);
      if (!can.canForward) throw forbidden();
      if (task.assignee_id === body.assigneeId) {
        throw httpError(
          400,
          "TASK_FORWARD_SAME",
          "This task is already with that person.",
        );
      }
      const people = await peopleFor(trx, [task.assignee_id, body.assigneeId]);
      await repository.updateTask(trx, taskId, {
        forward: { to: body.assigneeId, by: userId },
      });
      await repository.addEvent(trx, {
        taskId,
        actorId: userId,
        kind: "forwarded",
        from: task.assignee_id
          ? (people.get(task.assignee_id)?.name ?? null)
          : null,
        to: people.get(body.assigneeId)?.name ?? null,
      });
      if (body.note) {
        await repository.insertComment(trx, {
          id: crypto.randomUUID(),
          taskId,
          authorId: userId,
          content: body.note,
          plainText: markdownToPlainText(body.note),
        });
      }
    });
    return await detail(userId, taskId);
  }

  async function addComment(
    userId: string,
    taskId: string,
    body: TaskCommentRequest,
  ): Promise<TaskDetailResponse> {
    await database.transaction().execute(async (trx) => {
      await loadVisible(trx, userId, taskId, { forUpdate: true });
      const plainText = markdownToPlainText(body.content);
      await repository.insertComment(trx, {
        id: crypto.randomUUID(),
        taskId,
        authorId: userId,
        content: body.content,
        plainText,
      });
      await repository.addEvent(trx, {
        taskId,
        actorId: userId,
        kind: "comment",
        to: snippetFrom(plainText, 80),
      });
      await repository.touchTask(trx, taskId);
    });
    return await detail(userId, taskId);
  }

  async function loadOwnComment(
    userId: string,
    taskId: string,
    commentId: string,
  ) {
    await loadVisible(database, userId, taskId);
    const comment = await repository.findComment(database, taskId, commentId);
    if (!comment) {
      throw httpError(
        404,
        "TASK_COMMENT_NOT_FOUND",
        "We couldn't find this comment.",
      );
    }
    if (comment.author_id !== userId && !(await access.canManage(userId))) {
      throw forbidden();
    }
    return comment;
  }

  async function editComment(
    userId: string,
    taskId: string,
    commentId: string,
    content: string,
  ): Promise<TaskDetailResponse> {
    await loadOwnComment(userId, taskId, commentId);
    await repository.editComment(database, commentId, {
      content,
      plainText: markdownToPlainText(content),
      editedBy: userId,
    });
    return await detail(userId, taskId);
  }

  async function deleteComment(
    userId: string,
    taskId: string,
    commentId: string,
  ): Promise<TaskDetailResponse> {
    await loadOwnComment(userId, taskId, commentId);
    await repository.deleteComment(database, commentId, userId);
    return await detail(userId, taskId);
  }

  /** The people a task can be given or forwarded to. */
  async function team(
    userId: string,
    search?: string,
  ): Promise<TaskTeamResponse> {
    if (!(await access.isTeamMember(userId))) throw forbidden();
    const rows = await repository.listTeamPeople(database, search?.trim());
    return {
      people: rows.map((row) => presentPerson({ ...row, is_deleted: false })),
    };
  }

  return {
    create,
    list,
    stats,
    detail,
    update,
    forward,
    addComment,
    editComment,
    deleteComment,
    team,
  };
}

export type TasksService = ReturnType<typeof createTasksService>;
