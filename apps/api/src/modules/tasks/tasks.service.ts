import { extname } from "node:path";
import type { Readable } from "node:stream";

import {
  TASK_ATTACHMENT_MAX_BYTES,
  TASKS_PAGE_SIZE,
  type TaskCommentRequest,
  type TaskCreateRequest,
  type TaskDetailResponse,
  type TaskForwardRequest,
  type TaskFromMessageRequest,
  type TaskListQuery,
  type TaskListResponse,
  type TaskPerson,
  type TaskPriority,
  type TaskStatsResponse,
  type TaskSavedChange,
  type TaskEventKind,
  type TaskStatus,
  type TaskTeamResponse,
  type TaskUpdateRequest,
} from "@veolms/contracts";
import type {
  Database,
  DatabaseExecutor,
  TaskGiving,
  TaskStanding,
} from "@veolms/database";
import type { Kysely, Transaction } from "kysely";

import { config } from "../../config.ts";
import { httpError } from "../../lib/errors.ts";
import { listPlatformPermissionHolders } from "../authorization/index.ts";
import {
  tellTicketOwner,
  ticketOfTask,
} from "../support/support-developer-task.ts";
import type { AppServices } from "../../services/index.ts";
import {
  DISCUSSION_DEFAULT_EXTENSION_FOR_MIME,
  createDiscussionUploadStore,
  getDiscussionAttachmentDisposition,
  isAllowedExtensionForMimeType,
  isSupportedDiscussionUploadMimeType,
} from "../discussion-uploads/index.ts";
import { createStorageGuard } from "../storage/index.ts";
import { markdownToPlainText, snippetFrom } from "../support/support.text.ts";
import { createTasksAccess, type TasksAccess } from "./tasks.access.ts";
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
import type { TaskChange } from "./tasks.chat-sync.ts";
import { taskNotes } from "./tasks.notify.ts";
import * as repository from "./tasks.repository.ts";

const OBJECT_PREFIX = "protected/task-uploads";
const DAILY_UPLOAD_BYTES = 500 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A signed link to a file is good for this long, then asked for again. */
const FILE_LINK_SECONDS = 15 * 60;

/** A file as the route receives it, before it is stored. */
export interface IncomingTaskFile {
  filename: string;
  mimetype: string;
  stream: Readable;
  isTruncated: () => boolean;
  /** Fields sent after the file are only readable once it is stored. */
  dimensions: () => { width: number | null; height: number | null };
}

function resolveExtension(fileName: string, mimeType: string): string {
  const ext = extname(fileName).toLowerCase();
  if (ext && isAllowedExtensionForMimeType(mimeType, ext)) return ext;
  return DISCUSSION_DEFAULT_EXTENSION_FOR_MIME[mimeType] ?? "";
}

const hasObjectStorage = () =>
  Boolean(config.STORAGE_ACCESS_KEY_ID && config.STORAGE_SECRET_ACCESS_KEY);

/** `bytes=a-b`, `bytes=a-` or `bytes=-n` on a file of `size` bytes. */
function parseByteRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | "unsatisfiable" | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start > end || start >= size ? "unsatisfiable" : { start, end };
}

const notFound = () =>
  httpError(404, "TASK_NOT_FOUND", "We couldn't find this task.");
const notFound404 = () =>
  httpError(404, "TASK_ATTACHMENT_NOT_FOUND", "File not found.");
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

/** A task as it is first saved. */
export interface NewTask {
  title: string;
  description: string;
  priority?: TaskCreateRequest["priority"];
  category?: TaskCreateRequest["category"];
  dueOn?: string | null | undefined;
  assigneeId: string | null;
  /** The chat messages it comes from, the one it belongs to first. */
  from?: { roomId: string; seqs: readonly number[] };
  /** It was for the owner of an area, and none is there: admins are told. */
  nobodyThere?: boolean;
}

/**
 * Tasks (TASK_MODULE_PLAN.md): make, list, change, forward and discuss a
 * task. A task is its own record; who may see and change it is in
 * `tasks.access.ts`.
 */
export function createTasksService({
  database,
  services,
  onChange,
}: {
  database: Kysely<Database>;
  services: AppServices;
  /** Told after a change is saved (chat catches up); never fails the change. */
  onChange?: (change: TaskChange) => Promise<void>;
}) {
  const announce = async (
    kind: TaskChange["kind"],
    done: TaskDetailResponse,
    actorId: string,
    extra: Partial<TaskChange> = {},
  ) => {
    await onChange?.({
      kind,
      taskId: done.task.id,
      title: done.task.title,
      actorId,
      roomId: done.task.source.roomId,
      seq: done.task.source.seq,
      ...extra,
    });
    return done;
  };
  const access = createTasksAccess(database);
  const storageGuard = createStorageGuard();
  const uploadStore = createDiscussionUploadStore(services.storage, {
    objectPrefix: OBJECT_PREFIX,
    diskDirectory: `${process.cwd()}/.data/task-uploads`,
  });
  // Files that came from chat are read where chat keeps them.
  const chatStore = createDiscussionUploadStore(services.storage, {
    objectPrefix: "protected/chat",
    diskDirectory: `${process.cwd()}/.data/chat-uploads`,
  });
  const fileNameOf = (storageKey: string) => storageKey.split("/").pop() ?? "";

  /** The person's own unsent uploads become the task's (or comment's) files. */
  async function claimFiles(
    db: DatabaseExecutor,
    userId: string,
    ids: readonly string[] | undefined,
    target: { taskId: string; commentId?: string },
  ) {
    const wanted = [...new Set(ids ?? [])];
    if (wanted.length === 0) return;
    const claimed = await repository.claimAttachments(
      db,
      userId,
      wanted,
      target,
    );
    if (claimed !== wanted.length) {
      throw httpError(
        400,
        "TASK_ATTACHMENT_INVALID",
        "One of the files can't be attached. Upload it again.",
      );
    }
  }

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
    // On `db`: inside a transaction a second connection could be waited for.
    if (!task || !(await createTasksAccess(db).canSee(viewerId, task))) {
      throw notFound();
    }
    return task;
  }

  /** Only these hear about a task: somebody who left the team does not. */
  async function onTeam(
    db: DatabaseExecutor,
    userIds: readonly (string | null)[],
  ) {
    const { isTeamMember } = createTasksAccess(db);
    const members: string[] = [];
    for (const id of new Set(userIds)) {
      if (id && (await isTeamMember(id))) members.push(id);
    }
    return members;
  }

  /** The assignee must be on the team (or nobody). */
  async function assertAssignable(
    assigneeId: string | null | undefined,
    on: TasksAccess = access,
  ) {
    if (!assigneeId) return;
    if (!(await on.isTeamMember(assigneeId))) {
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
    const [events, comments, attachments, can, ticket] = await Promise.all([
      repository.listEvents(database, taskId),
      repository.listComments(database, taskId),
      repository.listAttachments(database, taskId),
      powers(viewerId, task),
      ticketOfTask(database, viewerId, taskId),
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
      ...(ticket ? { supportTicket: ticket } : {}),
    };
  }

  /** Saves a new task, its history and the note to whoever gets it. */
  async function insertNew(
    trx: Transaction<Database>,
    userId: string,
    task: NewTask,
  ): Promise<string> {
    const { assigneeId, title, from } = task;
    const created = await repository.insertTask(trx, {
      title,
      description: task.description,
      plainText: markdownToPlainText(task.description),
      priority: task.priority ?? "medium",
      category: task.category ?? null,
      dueOn: task.dueOn ?? null,
      assigneeId,
      createdBy: userId,
      ...(from
        ? {
            sourceKind: "chat",
            sourceRoomId: from.roomId,
            sourceMessageSeq: from.seqs[0]!,
          }
        : { sourceKind: "manual" }),
    });
    const id = String(created.id);
    await repository.addEvent(trx, {
      taskId: id,
      actorId: userId,
      kind: "created",
      to: title,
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
    if (task.nobodyThere && !assigneeId) {
      const can = createTasksAccess(trx);
      const admins = await listPlatformPermissionHolders(
        trx,
        "platform.settings.update",
        200,
      );
      const recipients = [];
      for (const adminId of admins) {
        recipients.push({
          id: adminId,
          maySee: adminId === userId || (await can.canReadAll(adminId)),
        });
      }
      await taskNotes.nobodyThere(trx, { taskId: id, title, recipients });
    }
    for (const seq of from?.seqs ?? []) {
      await repository.copyChatFilesToTask(trx, id, from!.roomId, seq);
    }
    await taskNotes.assigned(trx, {
      taskId: id,
      title,
      actorId: userId,
      actorName: (await peopleFor(trx, [userId])).get(userId)?.name ?? "",
      recipientId: assigneeId,
      forwarded: false,
    });
    return id;
  }

  /**
   * Makes a task in the caller's transaction, so what the caller saves with
   * it is there exactly when the task is. `from`: the chat messages whose
   * files come along; the first has one task, which is answered if it is
   * there. Tell the chat with `announceCreated` once it is saved.
   */
  async function createIn(
    trx: Transaction<Database>,
    userId: string,
    task: NewTask,
  ): Promise<string> {
    // Asked on the caller's connection: it holds one already.
    const within = createTasksAccess(trx);
    if (!(await within.isTeamMember(userId))) throw forbidden();
    assertRealDay(task.dueOn);
    await assertAssignable(task.assigneeId, within);
    if (task.from) {
      const { roomId, seqs } = task.from;
      const seq = seqs[0]!;
      if (!(await repository.findChatMessageFor(trx, userId, roomId, seq))) {
        throw httpError(
          404,
          "TASK_MESSAGE_NOT_FOUND",
          "We couldn't find that message.",
        );
      }
      const existing = await repository.findTaskBySource(trx, roomId, seq);
      if (existing) return String(existing.id);
    }
    return await insertNew(trx, userId, task);
  }

  const announceCreated = async (userId: string, taskId: string) =>
    void (await announce("created", await detail(userId, taskId), userId));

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
      const id = await insertNew(trx, userId, {
        title: body.title,
        description,
        priority: body.priority,
        category: body.category,
        dueOn: body.dueOn,
        assigneeId,
      });
      await claimFiles(trx, userId, body.attachmentIds, { taskId: id });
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
    // Off the team: the empty list a stranger gets.
    if (!(await access.isTeamMember(userId))) {
      return { items: [], total: 0, nextCursor: null };
    }
    const now = new Date();
    const offset = decodeOffset(query.cursor);
    const limit = query.limit ?? TASKS_PAGE_SIZE;
    const today = indiaClock(now).date;
    const filters: repository.TaskFilters = {
      viewerId: userId,
      scope: query.scope,
      // The contract lets only these words through.
      statuses: query.status?.split(",") as repository.TaskFilters["statuses"],
      exceptStatuses: Boolean(query.exceptStatus),
      assignee: query.assignee === "me" ? userId : query.assignee,
      creatorId: query.creator,
      priorities: query.priority?.split(",") as TaskPriority[] | undefined,
      exceptPriorities: Boolean(query.exceptPriority),
      category: query.category,
      roomId: query.roomId,
      today,
      stuckSince: stuckBefore(now),
      overdueBefore: query.overdue ? today : undefined,
      stuckBefore: query.stuck ? stuckBefore(now) : undefined,
      search: query.search || undefined,
    };
    const [rows, total, manage] = await Promise.all([
      repository.listTasks(database, filters, query.sort, offset, limit),
      repository.countMatching(database, filters),
      access.canManage(userId),
    ]);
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
      // The same rule as `powers`, with the right asked once for the page.
      items: page.map((row) => ({
        ...presentSummary(row, people, roomTitles, now),
        canChange: manage || access.isOwner(userId, row),
      })),
      total,
      nextCursor: rows.length > limit ? String(offset + limit) : null,
    };
  }

  async function stats(
    userId: string,
    scope: TaskListQuery["scope"],
    roomId?: string,
    assignee?: string,
  ): Promise<TaskStatsResponse> {
    if (scope === "team" && !(await access.canReadAll(userId))) {
      throw forbidden();
    }
    if (!(await access.isTeamMember(userId))) {
      return { todo: 0, doing: 0, review: 0, done: 0, overdue: 0, stuck: 0 };
    }
    const now = new Date();
    const today = indiaClock(now).date;
    const stuck = stuckBefore(now);
    const counts = await repository.countTasks(
      database,
      // Only the team's counts narrow to a person: the others are your own.
      {
        viewerId: userId,
        scope,
        roomId,
        assignee: scope === "team" ? assignee : undefined,
      },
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
    const unowned = perPerson.find((row) => !row.assignee_id);
    return {
      ...counts,
      nobody:
        (unowned?.todo ?? 0) + (unowned?.doing ?? 0) + (unowned?.review ?? 0),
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
                review: row.review,
                overdue: row.overdue,
                stuck: row.stuck,
              },
            ]
          : [];
      }),
    };
  }

  /**
   * An Undo must not write over a newer change of the same kind, also when
   * the value is the same again. Call under the task's lock.
   */
  async function assertNothingNewer(
    database: DatabaseExecutor,
    taskId: string,
    undoes: string | undefined,
    kinds: TaskEventKind[],
  ) {
    if (
      undoes &&
      (await repository.hasEventAfter(database, taskId, undoes, kinds))
    ) {
      throw httpError(
        409,
        "TASK_CHANGED_SINCE",
        "This task was changed again since, so it was not undone.",
      );
    }
  }

  /** As it stands now, for the event of the change about to be made. */
  function givingOf(task: {
    assignee_id: string | null;
    assigned_by: string | null;
    forwarded_by: string | null;
    forwarded_at: Date | null;
  }): TaskGiving {
    return {
      assigneeId: task.assignee_id,
      assignedBy: task.assigned_by,
      forwardedBy: task.forwarded_by,
      forwardedAt: task.forwarded_at?.toISOString() ?? null,
    };
  }

  /**
   * An Undo that gives the task back puts its giver and forwarder back too,
   * from the event it takes back, never from the browser. Only one's own change
   * is taken back, and only if one still sees the task afterwards. Nothing is
   * put back for an older event, and somebody who has left the team stays out.
   */
  async function givingToRestore(
    database: DatabaseExecutor,
    userId: string,
    task: { created_by: string | null },
    taskId: string,
    undoes: string | undefined,
    assigneeId: string | null,
  ) {
    if (!undoes) return undefined;
    const was = await repository.findGivingBefore(
      database,
      taskId,
      undoes,
      userId,
    );
    if (!was || was.assigneeId !== assigneeId) return undefined;
    const still = async (id: string | null) =>
      id && (await access.isTeamMember(id)) ? id : null;
    const forwardedBy = await still(was.forwardedBy);
    const assignedBy = await still(was.assignedBy);
    const sees =
      access.isInvolved(userId, {
        assignee_id: assigneeId,
        created_by: task.created_by,
        assigned_by: assignedBy,
        forwarded_by: forwardedBy,
      }) || (await access.canReadAll(userId));
    if (!sees) return undefined;
    return {
      assignedBy,
      forwardedBy,
      forwardedAt: forwardedBy ? was.forwardedAt : null,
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
    let change: TaskSavedChange | undefined;
    await database.transaction().execute(async (trx) => {
      const task = await loadVisible(trx, userId, taskId, { forUpdate: true });
      const can = await powers(userId, task);
      if (!can.canChange) throw forbidden();
      if (body.assigneeId !== undefined && !can.canManage) throw forbidden();
      await assertNothingNewer(trx, taskId, body.undoes, [
        ...(body.status !== undefined ? ["status" as const] : []),
        ...(body.priority !== undefined ? ["priority" as const] : []),
        ...(body.dueOn !== undefined ? ["due" as const] : []),
        ...(body.assigneeId !== undefined
          ? ["assigned" as const, "forwarded" as const]
          : []),
      ]);
      /** What this write goes over, for its Undo. */
      const before: TaskSavedChange["before"] = {};

      const patch: repository.TaskPatch = {};
      const events: Parameters<typeof repository.addEvent>[1][] = [];
      let stood: TaskStanding | undefined;
      const log = (
        kind: Parameters<typeof repository.addEvent>[1]["kind"],
        from: string | null,
        to: string | null,
      ) => events.push({ taskId, actorId: userId, kind, from, to });

      if (body.status !== undefined && body.status !== task.status) {
        before.status = task.status as TaskStatus;
        patch.status = body.status;
        patch.statusChangedBy = userId;
        stood = {
          statusChangedAt: task.status_changed_at.toISOString(),
          statusChangedBy: task.status_changed_by,
          doneAt: task.done_at?.toISOString() ?? null,
          doneBy: task.done_by,
        };
        if (body.undoes) {
          const earlier = await repository.findStandingBefore(
            trx,
            taskId,
            body.undoes,
            userId,
          );
          if (earlier?.from === STATUS_WORDS[body.status])
            patch.standing = earlier.was;
        }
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
          before.dueOn = was;
          patch.dueOn = body.dueOn;
          log("due", was, body.dueOn);
        }
      }
      if (body.category !== undefined && body.category !== task.category) {
        patch.category = body.category;
      }
      if (body.priority !== undefined && body.priority !== task.priority) {
        before.priority =
          task.priority as TaskSavedChange["before"]["priority"];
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
        before.assigneeId = task.assignee_id;
        patch.assignee = { id: body.assigneeId, by: userId };
        patch.restore = await givingToRestore(
          trx,
          userId,
          task,
          taskId,
          body.undoes,
          body.assigneeId,
        );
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
      if (Object.keys(patch).length === 0) return;
      await repository.updateTask(trx, taskId, patch);
      let eventId = "";
      for (const event of events) {
        eventId = await repository.addEvent(trx, {
          ...event,
          ...(event.kind === "assigned" ? { was: givingOf(task) } : {}),
          ...(event.kind === "status" ? { was: stood } : {}),
        });
      }
      if (Object.keys(before).length) change = { id: eventId, before };
      const actorName =
        (await peopleFor(trx, [userId])).get(userId)?.name ?? "";
      if (patch.status === "done") {
        const told = await tellTicketOwner(trx, {
          taskId,
          eventId,
          actorId: userId,
          actorName,
        });
        await taskNotes.done(trx, {
          taskId,
          title: task.title,
          actorId: userId,
          actorName,
          // Told of the ticket already, which says the same.
          recipientIds: (
            await onTeam(trx, [
              task.created_by,
              task.assigned_by,
              task.forwarded_by,
            ])
          ).filter((id) => !told.includes(id)),
        });
      }
      if (patch.assignee) {
        await taskNotes.assigned(trx, {
          taskId,
          title: task.title,
          actorId: userId,
          actorName,
          recipientId: patch.assignee.id,
          forwarded: false,
        });
      }
    });
    const done = await announce(
      "updated",
      await detail(userId, taskId),
      userId,
    );
    return { ...done, change };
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
    let change: TaskSavedChange | undefined;
    await database.transaction().execute(async (trx) => {
      const task = await loadVisible(trx, userId, taskId, { forUpdate: true });
      const can = await powers(userId, task);
      if (!can.canForward) throw forbidden();
      await assertNothingNewer(trx, taskId, body.undoes, [
        "assigned",
        "forwarded",
      ]);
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
        restore: await givingToRestore(
          trx,
          userId,
          task,
          taskId,
          body.undoes,
          body.assigneeId,
        ),
      });
      const eventId = await repository.addEvent(trx, {
        taskId,
        actorId: userId,
        kind: "forwarded",
        was: givingOf(task),
        from: task.assignee_id
          ? (people.get(task.assignee_id)?.name ?? null)
          : null,
        to: people.get(body.assigneeId)?.name ?? null,
      });
      change = { id: eventId, before: { assigneeId: task.assignee_id } };
      await taskNotes.assigned(trx, {
        taskId,
        title: task.title,
        actorId: userId,
        actorName: (await peopleFor(trx, [userId])).get(userId)?.name ?? "",
        recipientId: body.assigneeId,
        forwarded: true,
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
    const done = await announce(
      "forwarded",
      await detail(userId, taskId),
      userId,
      { assigneeId: body.assigneeId },
    );
    return { ...done, change };
  }

  async function addComment(
    userId: string,
    taskId: string,
    body: TaskCommentRequest,
  ): Promise<TaskDetailResponse> {
    await database.transaction().execute(async (trx) => {
      const task = await loadVisible(trx, userId, taskId, { forUpdate: true });
      const plainText = markdownToPlainText(body.content);
      const commentId = crypto.randomUUID();
      await repository.insertComment(trx, {
        id: commentId,
        taskId,
        authorId: userId,
        content: body.content,
        plainText,
      });
      await claimFiles(trx, userId, body.attachmentIds, { taskId, commentId });
      await repository.addEvent(trx, {
        taskId,
        actorId: userId,
        kind: "comment",
        to: snippetFrom(plainText, 80),
      });
      await repository.touchTask(trx, taskId);
      await taskNotes.commented(trx, {
        taskId,
        title: task.title,
        actorId: userId,
        actorName: (await peopleFor(trx, [userId])).get(userId)?.name ?? "",
        snippet: snippetFrom(plainText, 120),
        recipientIds: await onTeam(trx, [
          task.assignee_id,
          task.created_by,
          task.assigned_by,
          task.forwarded_by,
        ]),
      });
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

  /**
   * Makes a task from a chat message the person is in: its text becomes the
   * description, its files come along by reference. A message has one task:
   * asking again answers the existing one.
   */
  async function createFromMessage(
    userId: string,
    body: TaskFromMessageRequest,
  ): Promise<{ detail: TaskDetailResponse; created: boolean }> {
    if (!(await access.isTeamMember(userId))) throw forbidden();
    assertRealDay(body.dueOn);
    const message = await repository.findChatMessageFor(
      database,
      userId,
      body.roomId,
      body.seq,
    );
    if (!message) {
      throw httpError(
        404,
        "TASK_MESSAGE_NOT_FOUND",
        "We couldn't find that message.",
      );
    }
    const existing = await repository.findTaskBySource(
      database,
      body.roomId,
      body.seq,
    );
    if (existing) {
      return {
        detail: await detail(userId, String(existing.id)),
        created: false,
      };
    }
    const description = message.body.trim();
    const title =
      body.title ?? snippetFrom(markdownToPlainText(description), 120);
    if (!title) {
      throw httpError(
        400,
        "TASK_TITLE_REQUIRED",
        "This message has only files. Give the task a title.",
      );
    }
    // Left out: the other person in a private chat, else the maker.
    const assigneeId =
      body.assigneeId === undefined
        ? message.isDirect && message.onlyOtherId
          ? message.onlyOtherId
          : userId
        : body.assigneeId;
    await assertAssignable(assigneeId);
    const taskId = await database.transaction().execute((trx) =>
      insertNew(trx, userId, {
        title,
        description,
        priority: body.priority,
        category: body.category,
        dueOn: body.dueOn,
        assigneeId,
        from: { roomId: body.roomId, seqs: [body.seq] },
      }),
    );
    return {
      detail: await announce("created", await detail(userId, taskId), userId),
      created: true,
    };
  }

  /**
   * Deletes a task (a mistake, or no longer wanted): its maker, or a task
   * manager. The timeline, comments and files go with it.
   */
  async function remove(userId: string, taskId: string): Promise<void> {
    const gone = await database.transaction().execute(async (trx) => {
      const task = await loadVisible(trx, userId, taskId, { forUpdate: true });
      const can = await powers(userId, task);
      if (!can.canManage && task.created_by !== userId) throw forbidden();
      const forwardRoomIds = await repository.listForwardCardRooms(trx, taskId);
      await repository.deleteTask(trx, taskId);
      return { task, forwardRoomIds };
    });
    await onChange?.({
      kind: "deleted",
      taskId,
      title: gone.task.title,
      actorId: userId,
      roomId: gone.task.source_room_id,
      seq:
        gone.task.source_message_seq === null
          ? null
          : Number(gone.task.source_message_seq),
      forwardRoomIds: gone.forwardRoomIds,
    });
  }

  /** Removes this person's uploads they never sent, a day after they were made. */
  async function tidyAbandonedUploads(userId: string) {
    const abandoned = await repository.listAbandonedAttachments(
      database,
      userId,
      new Date(Date.now() - DAY_MS),
    );
    if (abandoned.length === 0) return;
    const removed = await repository.deleteUnclaimedAttachments(
      database,
      abandoned.map((row) => row.id),
    );
    await Promise.all(
      removed.map((row) => uploadStore.remove(fileNameOf(row.storage_key))),
    );
  }

  /** Stores a file to send with a task or comment (by its id, afterwards). */
  async function uploadAttachment(
    userId: string,
    file: IncomingTaskFile,
    roles: readonly string[] = [],
  ) {
    if (!(await access.isTeamMember(userId))) throw forbidden();
    if (!isSupportedDiscussionUploadMimeType(file.mimetype)) {
      throw httpError(
        415,
        "UNSUPPORTED_MEDIA_TYPE",
        "Choose an image, a video, a PDF or a document.",
      );
    }
    const usedBytes = await repository.uploadedBytesSince(
      database,
      userId,
      new Date(Date.now() - DAY_MS),
    );
    if (usedBytes >= DAILY_UPLOAD_BYTES) {
      throw httpError(
        429,
        "UPLOAD_QUOTA_EXCEEDED",
        "You've added a lot of files today. Try again tomorrow.",
      );
    }
    await storageGuard.precheck(database, { userId, roles, bytes: 0 });
    const id = crypto.randomUUID();
    const fileName = `${id}${resolveExtension(file.filename, file.mimetype)}`;
    const stored = await uploadStore.putNamedFromStream({
      fileName,
      mimeType: file.mimetype,
      stream: file.stream,
    });
    if (stored.size > TASK_ATTACHMENT_MAX_BYTES || file.isTruncated()) {
      await uploadStore.remove(fileName);
      throw httpError(413, "PAYLOAD_TOO_LARGE", "Files can be up to 50 MB.");
    }
    if (stored.size === 0) {
      await uploadStore.remove(fileName);
      throw httpError(400, "EMPTY_FILE", "This file is empty.");
    }
    const row = {
      id,
      ownerId: userId,
      kind: file.mimetype.startsWith("image/")
        ? "image"
        : file.mimetype.startsWith("video/")
          ? "video"
          : file.mimetype.startsWith("audio/")
            ? "audio"
            : "file",
      storageKey: `${OBJECT_PREFIX}/${fileName}`,
      fileName: file.filename.slice(0, 255) || fileName,
      mimeType: file.mimetype,
      fileSize: stored.size,
      ...file.dimensions(),
    };
    try {
      await database.transaction().execute(async (trx) => {
        await storageGuard.assertCanStore(trx, {
          userId,
          roles,
          bytes: row.fileSize,
        });
        await repository.insertAttachment(trx, row);
      });
    } catch (error) {
      await uploadStore.remove(fileName);
      throw error;
    }
    void tidyAbandonedUploads(userId).catch(() => undefined);
    return presentAttachment({
      id,
      comment_id: null,
      kind: row.kind,
      file_name: row.fileName,
      mime_type: row.mimeType,
      file_size: String(row.fileSize),
      width: row.width,
      height: row.height,
      duration_ms: null,
    });
  }

  /**
   * A file for its uploader while unsent; once sent, for anyone who may see
   * the task. A signed link when files are in object storage.
   */
  async function openAttachment(
    viewerId: string,
    attachmentId: string,
    rangeHeader?: string,
  ) {
    const file = await repository.findAttachment(database, attachmentId);
    if (!file) throw notFound404();
    const allowed = file.task_id
      ? await access.canSee(viewerId, file)
      : file.owner_id === viewerId && (await access.isTeamMember(viewerId));
    if (!allowed) throw notFound404();
    const disposition = getDiscussionAttachmentDisposition(
      file.mime_type,
      file.file_name,
    );
    if (hasObjectStorage()) {
      const url = await services.storage.getPresignedGetUrl(
        file.storage_key,
        FILE_LINK_SECONDS,
        { responseContentDisposition: disposition },
      );
      return { kind: "redirect" as const, url, maxAge: FILE_LINK_SECONDS - 60 };
    }
    const store = file.chat_upload_id ? chatStore : uploadStore;
    const name = fileNameOf(file.storage_key);
    const whole = await store.get(name);
    if (!whole) throw notFound404();
    // A video seeks by asking for byte ranges; without them it restarts at 0.
    const range = parseByteRange(rangeHeader, whole.size);
    if (range === "unsatisfiable") {
      whole.stream.destroy();
      throw httpError(
        416,
        "RANGE_NOT_SATISFIABLE",
        "That part is not in the file.",
      );
    }
    let stored = whole;
    if (range) {
      whole.stream.destroy();
      stored = (await store.get(name, range)) ?? whole;
    }
    return {
      kind: "stream" as const,
      stream: stored.stream,
      size: stored.size,
      range: range && stored !== whole ? range : null,
      mimeType: file.mime_type,
      disposition,
    };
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

  /**
   * An open task of the assignee that looks like `title` and that this
   * person may open (the agent's duplicate check).
   */
  async function similarOpen(
    userId: string,
    assigneeId: string | null,
    title: string,
  ): Promise<{ id: string; title: string } | null> {
    if (!(await access.isTeamMember(userId))) throw forbidden();
    return await repository.findSimilarOpen(
      database,
      assigneeId,
      title,
      (await access.canReadAll(userId)) ? null : userId,
    );
  }

  /** Those of these people who may be given tasks, in the same order. */
  async function assignable(
    userIds: readonly string[],
    executor: DatabaseExecutor = database,
  ): Promise<TaskPerson[]> {
    const team = createTasksAccess(executor);
    const rows = await repository.getPeople(executor, userIds);
    const people: TaskPerson[] = [];
    for (const id of userIds) {
      const row = rows.find((one) => one.id === id && !one.is_deleted);
      if (row && (await team.isTeamMember(id))) people.push(presentPerson(row));
    }
    return people;
  }

  /** Whether this person is on the team (may make and be given tasks). */
  async function isTeamMember(userId: string): Promise<boolean> {
    return await access.isTeamMember(userId);
  }

  return {
    create,
    createIn,
    announceCreated,
    createFromMessage,
    similarOpen,
    assignable,
    leastBusy: async (userIds: readonly string[]) =>
      await repository.findLeastBusy(database, userIds),
    isTeamMember,
    uploadAttachment,
    openAttachment,
    list,
    stats,
    detail,
    update,
    forward,
    remove,
    addComment,
    editComment,
    deleteComment,
    team,
  };
}

export type TasksService = ReturnType<typeof createTasksService>;
