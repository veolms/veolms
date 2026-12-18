import {
  CHAT_TASK_STUCK_DAYS,
  CHAT_TASK_TITLE_MAX_CHARS,
  CHAT_TASKS_PAGE_SIZE,
  type ChatAllTasksQuery,
  type ChatPerson,
  type ChatTaskCreateRequest,
  type ChatTaskDetailResponse,
  type ChatTaskOverviewQuery,
  type ChatTaskOverviewResponse,
  type ChatTaskPatchRequest,
  type ChatTaskStatus,
  type ChatTaskSummary,
  type ChatTaskUpdateRequest,
} from "@veolms/contracts";

import { createOutboxService } from "../../../events/outbox.service.ts";
import { createDirectService } from "../direct/direct.service.ts";
import { createMessagesService } from "../messages/messages.service.ts";
import { encodeChatEvent } from "../realtime/chat-bus.ts";
import { ChatErrors } from "../shared/chat.errors.ts";
import { presentMessage } from "../shared/chat.presenters.ts";
import { createRoomViews } from "../shared/chat.room-views.ts";
import type { ChatRuntime } from "../shared/chat.runtime.ts";
import { indiaClock } from "../shared/chat.task-dates.ts";

const STATUS_WORDS: Record<ChatTaskStatus, string> = {
  todo: "To do",
  doing: "Doing",
  done: "Done",
};

/** A task's title as it reads inside a chat line: short, on one line. */
function inLine(title: string) {
  const one = title.replace(/\s+/g, " ").trim();
  return one.length > 60 ? `${one.slice(0, 59)}…` : one;
}

/** `2030-02-31` is well formed but not a day. */
function assertRealDay(day: string | null | undefined) {
  if (!day) return;
  const parsed = new Date(`${day}T00:00:00Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== day
  ) {
    throw ChatErrors.taskDayInvalid();
  }
}

/**
 * Chat tasks (CHAT_TASKS_PLAN_V2.md): make a message a task with a title,
 * an assignee and a due day; move it through to do, doing and done; list a
 * chat's tasks, or everyone's across chats. Only in chats where every
 * active member is chat staff; any member may change any task, and the
 * assignee is always a current member. Each change leaves a line in the chat.
 */
export function createTasksService(runtime: ChatRuntime) {
  const { database, repository, access } = runtime;
  const views = createRoomViews(runtime);
  const outbox = createOutboxService();
  const direct = createDirectService(runtime);
  const messages = createMessagesService(runtime);

  const DAY_MS = 24 * 60 * 60 * 1000;
  const stuckBefore = () =>
    new Date(Date.now() - CHAT_TASK_STUCK_DAYS * DAY_MS);

  async function peopleById(ids: ReadonlyArray<string | null>) {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    const rows = await repository.getPeople(database, wanted);
    return new Map(
      rows.map((row) => [
        row.id,
        {
          id: row.id,
          name: row.is_deleted ? "Deleted user" : row.display_name,
          avatarUrl: row.is_deleted ? null : (row.avatar_data_url ?? null),
        } satisfies ChatPerson,
      ]),
    );
  }

  function logEvent(
    taskId: string | null | undefined,
    actorId: string,
    kind: "created" | "assigned" | "status" | "title" | "due" | "forwarded",
    from: string | null = null,
    to: string | null = null,
  ) {
    if (!taskId) return Promise.resolve();
    // The timeline is a record; a lost line is not worth failing a change for.
    return repository
      .addTaskEvent(database, { taskId, actorId, kind, from, to })
      .catch(() => undefined);
  }

  /** Throws unless the person is in this chat and tasks are allowed there. */
  async function assertTasksAllowed(userId: string, roomId: string) {
    const ctx = await views.assertCanRead(database, userId, roomId);
    if (!(await access.allowsTasks(database, ctx.room))) {
      throw ChatErrors.noAccess();
    }
    return ctx;
  }

  async function loadMessage(roomId: string, seq: number) {
    const row = await repository.findMessage(database, roomId, seq);
    if (!row || row.deleted_at) throw ChatErrors.messageNotFound();
    return row;
  }

  /**
   * Gives the message a new change number (so every cached page and device
   * catches up), then tells everyone: the message (its chip) and the
   * chat (its open-task count).
   */
  async function publishChange(roomId: string, seq: number) {
    await repository.changeMessage(database, roomId, seq, { kind: "touch" });
    const message = presentMessage(await loadMessage(roomId, seq));
    try {
      await repository.publish(database, [
        ...encodeChatEvent({
          type: "update",
          roomId,
          seq,
          eventSeq: message.eventSeq,
          json: JSON.stringify(message),
        }),
        ...encodeChatEvent({
          type: "room",
          roomId,
          eventSeq: message.eventSeq,
        }),
      ]);
    } catch {
      // Best effort: clients catch up by number.
    }
    return message;
  }

  async function nameOf(userId: string) {
    const [person] = await repository.getPeople(database, [userId]);
    return person?.display_name ?? "Someone";
  }

  /** The chat's own history: a one-line system message about the change. */
  async function postLine(
    userId: string,
    ctx: { role: string },
    roomId: string,
    body: string,
  ) {
    try {
      const result = await repository.sendMessage(database, {
        roomId,
        id: crypto.randomUUID(),
        senderId: userId,
        senderRole: ctx.role,
        clientId: null,
        kind: "system",
        body,
        replyToSeq: null,
        mentions: [],
        mentionAll: false,
        exemptLimits: true,
        maxBeforeAccept: null,
      });
      if (result.outcome !== "sent" || result.message_seq === null) return;
      const line = presentMessage(
        await loadMessage(roomId, Number(result.message_seq)),
      );
      await repository.publish(
        database,
        encodeChatEvent({
          type: "message",
          roomId,
          seq: line.seq,
          eventSeq: line.eventSeq,
          json: JSON.stringify(line),
        }),
      );
    } catch {
      // The task changed; a missing history line is not worth failing for.
    }
  }

  /** The new assignee's push, unless they gave it to themselves. */
  async function notifyAssigned(
    userId: string,
    ctx: { room: { id: string; kind: string; title: string | null } },
    assigneeId: string,
    title: string,
    seq: number,
  ) {
    if (assigneeId === userId) return;
    try {
      const [peer] =
        ctx.room.kind === "direct"
          ? await repository.listDirectPeers(database, assigneeId, [
              ctx.room.id,
            ])
          : [];
      await database.transaction().execute(async (trx) => {
        await outbox.publish(trx, {
          type: "chat.task_assigned",
          version: 1,
          dedupeKey: `chat.task_assigned:${ctx.room.id}:${seq}:${assigneeId}:${crypto.randomUUID()}`,
          occurredAt: new Date(),
          payload: {
            recipientUserId: assigneeId,
            actorName: (await nameOf(userId)).slice(0, 255),
            roomTitle: (peer?.display_name ?? ctx.room.title ?? "Chat").slice(
              0,
              255,
            ),
            taskTitle: inLine(title).slice(0, 255) || "Task",
            deepLink: `/chat/${ctx.room.id}?seq=${seq}`,
          },
        });
      });
    } catch {
      // The task is saved; a lost push is not fatal.
    }
  }

  /** A person to give a task to must be in the chat now. */
  function assertMember(memberIds: readonly string[], assigneeId: string) {
    if (!memberIds.includes(assigneeId))
      throw ChatErrors.taskAssigneeNotMember();
  }

  async function assignLine(
    userId: string,
    ctx: { role: string },
    roomId: string,
    title: string,
    assigneeId: string | null,
  ) {
    const actor = await nameOf(userId);
    const text = inLine(title);
    await postLine(
      userId,
      ctx,
      roomId,
      assigneeId === null
        ? `${actor} unassigned '${text}'`
        : `${actor} assigned '${text}' to ${
            assigneeId === userId ? "themselves" : await nameOf(assigneeId)
          }`,
    );
  }

  /**
   * Changes a task and records it: on the timeline, and (where the person
   * is in the chat) as a line in it. `ctx` is null for a task admin who is
   * not in the chat: no line is posted there.
   */
  async function applyChange(
    userId: string,
    ctx: {
      role: string;
      room: { id: string; kind: string; title: string | null };
    } | null,
    roomId: string,
    seq: number,
    row: Awaited<ReturnType<typeof loadMessage>>,
    input: ChatTaskUpdateRequest,
  ) {
    if (input.assigneeId) {
      assertMember(
        await repository.listActiveMemberIds(database, roomId),
        input.assigneeId,
      );
    }
    assertRealDay(input.dueOn);
    const oldTitle = row.task_title ?? "";
    const title = input.title ?? oldTitle;
    const statusChanged =
      input.status !== undefined && input.status !== row.task_status;
    const titleChanged = input.title !== undefined && input.title !== oldTitle;
    const dueChanged =
      input.dueOn !== undefined && input.dueOn !== (row.task_due_on ?? null);
    const assigneeChanged =
      input.assigneeId !== undefined &&
      input.assigneeId !== (row.task_assignee_id ?? null);
    await repository.updateTask(database, userId, roomId, seq, {
      // Unchanged values are not written: a status keeps its "since".
      status: statusChanged ? input.status : undefined,
      title: input.title,
      assigneeId: input.assigneeId,
      dueOn: input.dueOn,
    });
    if (assigneeChanged && input.assigneeId) {
      await repository.setTaskGiver(database, roomId, seq, userId);
    }
    const message = await publishChange(roomId, seq);
    const taskId = message.task?.id;
    const actor = await nameOf(userId);
    if (statusChanged && input.status) {
      await logEvent(
        taskId,
        userId,
        "status",
        row.task_status ? STATUS_WORDS[row.task_status] : null,
        STATUS_WORDS[input.status],
      );
      if (ctx) {
        await postLine(
          userId,
          ctx,
          roomId,
          input.status === "done"
            ? `${actor} marked '${inLine(title)}' done`
            : `${actor} moved '${inLine(title)}' to ${STATUS_WORDS[input.status]}`,
        );
      }
    }
    if (titleChanged) await logEvent(taskId, userId, "title", oldTitle, title);
    if (dueChanged) {
      await logEvent(
        taskId,
        userId,
        "due",
        row.task_due_on ?? null,
        input.dueOn ?? null,
      );
    }
    if (assigneeChanged) {
      await logEvent(
        taskId,
        userId,
        "assigned",
        row.task_assignee_name ?? null,
        input.assigneeId ? await nameOf(input.assigneeId) : null,
      );
      if (ctx) {
        await assignLine(userId, ctx, roomId, title, input.assigneeId ?? null);
      }
      if (input.assigneeId && ctx) {
        await notifyAssigned(userId, ctx, input.assigneeId, title, seq);
      }
    }
    return { message };
  }

  /** What the viewer may do with a task they can see. */
  async function powers(
    userId: string,
    row: {
      assignee_id: string | null;
      created_by: string;
      assigned_by: string | null;
      forwarded_by: string | null;
      viewer_member_id: string | null;
    },
  ) {
    const admin = await access.isManager(database, userId);
    const owner = row.assignee_id === userId || row.created_by === userId;
    const involved =
      owner ||
      row.assigned_by === userId ||
      row.forwarded_by === userId ||
      row.viewer_member_id !== null;
    return {
      admin,
      canForward: admin || owner,
      canChange: admin || owner || row.viewer_member_id !== null,
      canSee: admin || involved,
    };
  }

  async function summaryOf(
    row: {
      id: string;
      room_id: string;
      message_seq: string;
      title: string;
      status: ChatTaskStatus;
      due_on: string | null;
      status_changed_at: Date;
      assignee_id: string | null;
      assigned_by: string | null;
      forwarded_by: string | null;
      room_title: string | null;
      viewer_member_id: string | null;
      overdue?: boolean;
      stuck?: boolean;
    },
    people: Map<string, ChatPerson>,
    roomTitle: string | null,
  ): Promise<ChatTaskSummary> {
    const today = indiaClock(new Date()).date;
    const person = (id: string | null) =>
      id ? (people.get(id) ?? null) : null;
    return {
      id: String(row.id),
      title: row.title,
      status: row.status,
      dueOn: row.due_on,
      statusChangedAt: row.status_changed_at.toISOString(),
      assignee: person(row.assignee_id),
      assignedBy: person(row.assigned_by),
      forwardedBy: person(row.forwarded_by),
      stuck:
        row.stuck ??
        (row.status === "doing" && row.status_changed_at <= stuckBefore()),
      overdue:
        row.overdue ??
        (row.status !== "done" && row.due_on !== null && row.due_on < today),
      roomId: row.viewer_member_id ? row.room_id : null,
      seq: Number(row.message_seq),
      roomTitle,
    };
  }

  return {
    async make(
      userId: string,
      roomId: string,
      seq: number,
      input: ChatTaskCreateRequest,
    ) {
      const ctx = await assertTasksAllowed(userId, roomId);
      const row = await loadMessage(roomId, seq);
      if (row.task_seq) return { message: presentMessage(row) };
      const memberIds = await repository.listActiveMemberIds(database, roomId);
      // Left out: the other person in a 2-person chat, else the maker.
      const assigneeId =
        input.assigneeId !== undefined
          ? input.assigneeId
          : memberIds.length === 2
            ? (memberIds.find((id) => id !== userId) ?? userId)
            : userId;
      if (assigneeId) assertMember(memberIds, assigneeId);
      const title = (
        input.title ??
        row.body.replace(/\s+/g, " ").trim().slice(0, CHAT_TASK_TITLE_MAX_CHARS)
      ).trim();
      if (!title) throw ChatErrors.taskTitleRequired();
      assertRealDay(input.dueOn);
      await repository.setTask(database, userId, roomId, seq, {
        title,
        assigneeId,
        dueOn: input.dueOn ?? null,
      });
      const message = await publishChange(roomId, seq);
      const taskId = message.task?.id;
      await logEvent(taskId, userId, "created", null, title);
      if (assigneeId) {
        await logEvent(
          taskId,
          userId,
          "assigned",
          null,
          await nameOf(assigneeId),
        );
        await assignLine(userId, ctx, roomId, title, assigneeId);
        await notifyAssigned(userId, ctx, assigneeId, title, seq);
      }
      return { message };
    },

    async remove(userId: string, roomId: string, seq: number) {
      await assertTasksAllowed(userId, roomId);
      const row = await loadMessage(roomId, seq);
      if (!row.task_seq) return { message: presentMessage(row) };
      await repository.removeTask(database, roomId, seq);
      return { message: await publishChange(roomId, seq) };
    },

    async update(
      userId: string,
      roomId: string,
      seq: number,
      input: ChatTaskUpdateRequest,
    ) {
      const ctx = await assertTasksAllowed(userId, roomId);
      const row = await loadMessage(roomId, seq);
      if (!row.task_seq) throw ChatErrors.messageNotFound();
      return applyChange(userId, ctx, roomId, seq, row, input);
    },

    async list(
      userId: string,
      roomId: string,
      query: {
        status: ChatTaskStatus;
        mine?: "1" | undefined;
        cursor?: number | undefined;
      },
    ) {
      await assertTasksAllowed(userId, roomId);
      const { rows, hasMore } = await repository.listTasks(
        database,
        userId,
        roomId,
        {
          status: query.status,
          assigneeId: query.mine ? userId : undefined,
          clearedSeq: await repository.clearedSeq(database, roomId, userId),
          before: query.cursor,
          limit: CHAT_TASKS_PAGE_SIZE,
        },
      );
      const last = rows[rows.length - 1];
      return {
        messages: rows.map(presentMessage),
        nextCursor: hasMore && last ? Number(last.seq) : null,
      };
    },

    /**
     * Forward: the task itself (same number, same timeline) moves to the new
     * assignee's chat with the person forwarding, as a copy of its message.
     * A task admin, or the task's assignee or maker, may do it.
     */
    async forward(userId: string, taskId: string, assigneeId: string) {
      const row = await repository.findTaskById(database, taskId, userId);
      if (!row || row.deleted_at) throw ChatErrors.messageNotFound();
      const power = await powers(userId, row);
      if (!power.canForward) throw ChatErrors.taskForwardDenied();
      if (assigneeId === userId || assigneeId === row.assignee_id) {
        throw ChatErrors.taskForwardTarget();
      }
      if (!(await access.isTeamMember(database, assigneeId))) {
        throw ChatErrors.taskForwardTarget();
      }
      if (!(await access.isTeamMember(database, userId))) {
        throw ChatErrors.taskForwardDenied();
      }
      const opened = await direct.start(userId, assigneeId, undefined, {
        teamToTeam: true,
      });
      const toRoomId = opened.room.id;
      const [destination] = await repository.getPeople(database, [assigneeId]);
      if (
        !destination ||
        destination.is_deleted ||
        !(await access.allowsTasks(database, { id: toRoomId, kind: "direct" }))
      ) {
        throw ChatErrors.taskForwardTarget();
      }
      const source = await repository.findMessage(
        database,
        row.room_id,
        Number(row.message_seq),
      );
      const files = (source?.attachments ?? []).filter((a) => !a.removed);
      const attachmentIds = await repository.copyUploadsForForward(database, {
        sourceRoomId: row.room_id,
        sourceIds: files.map((a) => a.id),
        ownerId: userId,
        roomId: toRoomId,
      });
      const sent = await messages.send(
        userId,
        toRoomId,
        {
          clientId: crypto.randomUUID(),
          body: row.body || row.title,
          ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
        },
        { forwarded: row.sender_id !== userId, teamToTeam: true },
      );
      const newSeq = sent.message.seq;
      const previousName = row.assignee_id
        ? await nameOf(row.assignee_id)
        : null;
      await repository.moveTask(database, taskId, {
        roomId: toRoomId,
        seq: newSeq,
        assigneeId,
        forwardedBy: userId,
      });
      await logEvent(
        taskId,
        userId,
        "forwarded",
        previousName,
        destination.display_name,
      );
      await publishChange(row.room_id, Number(row.message_seq));
      await publishChange(toRoomId, newSeq);
      if (row.viewer_member_id) {
        const ctx = await views.assertCanRead(database, userId, row.room_id);
        await postLine(
          userId,
          ctx,
          row.room_id,
          `${await nameOf(userId)} forwarded '${inLine(row.title)}' to ${destination.display_name}`,
        );
      }
      await notifyAssigned(
        userId,
        { room: { id: toRoomId, kind: "direct", title: null } },
        assigneeId,
        row.title,
        newSeq,
      );
      return { taskId, roomId: toRoomId, seq: newSeq };
    },

    /** Change a task by its number, also for a task admin outside its chat. */
    async patch(userId: string, taskId: string, input: ChatTaskPatchRequest) {
      const found = await repository.findTaskById(database, taskId, userId);
      if (!found || found.deleted_at) throw ChatErrors.messageNotFound();
      const power = await powers(userId, found);
      if (!power.canChange) throw ChatErrors.noAccess();
      const seq = Number(found.message_seq);
      const row = await loadMessage(found.room_id, seq);
      const ctx = found.viewer_member_id
        ? await assertTasksAllowed(userId, found.room_id)
        : null;
      return applyChange(userId, ctx, found.room_id, seq, row, input);
    },

    async detail(
      userId: string,
      taskId: string,
    ): Promise<ChatTaskDetailResponse> {
      const row = await repository.findTaskById(database, taskId, userId);
      if (!row || row.deleted_at) throw ChatErrors.messageNotFound();
      const power = await powers(userId, row);
      if (!power.canSee) throw ChatErrors.noAccess();
      const events = await repository.listTaskEvents(database, taskId);
      const people = await peopleById([
        row.assignee_id,
        row.assigned_by,
        row.forwarded_by,
        ...events.map((event) => event.actor_id),
      ]);
      const [peer] =
        row.viewer_member_id && row.room_kind === "direct"
          ? await repository.listDirectPeers(database, userId, [row.room_id])
          : [];
      return {
        task: await summaryOf(
          row,
          people,
          peer?.display_name ?? row.room_title,
        ),
        body: row.body,
        attachmentCount: row.viewer_member_id ? row.attachment_count : 0,
        events: events.map((event) => ({
          id: String(event.id),
          kind: event.kind,
          actor: event.actor_id ? (people.get(event.actor_id) ?? null) : null,
          from: event.from_value,
          to: event.to_value,
          at: event.created_at.toISOString(),
        })),
        canForward: power.canForward,
        canChange: power.canChange,
      };
    },

    /** The team's tasks (task admins), or those the person gave to others. */
    async overview(
      userId: string,
      query: ChatTaskOverviewQuery,
    ): Promise<ChatTaskOverviewResponse> {
      if (
        query.view === "team" &&
        !(await access.isManager(database, userId))
      ) {
        throw ChatErrors.noAccess();
      }
      const today = indiaClock(new Date()).date;
      const before = stuckBefore();
      const { rows, hasMore } = await repository.listTaskOverview(
        database,
        userId,
        {
          view: query.view,
          status: query.status,
          personId: query.person,
          before: query.cursor,
          limit: CHAT_TASKS_PAGE_SIZE,
          today,
          stuckBefore: before,
        },
      );
      const peers = new Map(
        (
          await repository.listDirectPeers(
            database,
            userId,
            rows
              .filter((r) => r.viewer_member_id && r.room_kind === "direct")
              .map((r) => r.room_id),
          )
        ).map((peer) => [peer.room_id, peer.display_name] as const),
      );
      let summaryRows;
      if (query.cursor === undefined) {
        summaryRows = await repository.summariseAllTasks(
          database,
          userId,
          query.view,
          today,
          before,
        );
      }
      const people = await peopleById([
        ...rows.flatMap((r) => [r.assignee_id, r.assigned_by, r.forwarded_by]),
        ...(summaryRows ?? []).map((r) => r.assigneeId),
      ]);
      const last = rows[rows.length - 1];
      const items = [];
      for (const r of rows) {
        items.push(
          await summaryOf(
            r,
            people,
            r.viewer_member_id
              ? (peers.get(r.room_id) ?? r.room_title)
              : r.room_kind === "direct"
                ? null
                : r.room_title,
          ),
        );
      }
      return {
        items,
        nextCursor: hasMore && last ? Number(last.id) : null,
        ...(summaryRows
          ? {
              summary: summaryRows.flatMap((count) => {
                const person = people.get(count.assigneeId);
                return person
                  ? [
                      {
                        person,
                        todo: count.todo,
                        doing: count.doing,
                        overdue: count.overdue,
                        stuck: count.stuck,
                      },
                    ]
                  : [];
              }),
            }
          : {}),
      };
    },

    /** Tasks from every task chat the person is in (empty for anyone else). */
    async listAll(userId: string, query: ChatAllTasksQuery) {
      const rooms = [];
      for (const room of await repository.listTaskRooms(database, userId)) {
        if (await access.allowsTasks(database, room)) rooms.push(room);
      }
      const roomIds = rooms.map((room) => room.id);
      const peers = new Map(
        (
          await repository.listDirectPeers(
            database,
            userId,
            rooms.filter((room) => room.kind === "direct").map((r) => r.id),
          )
        ).map((peer) => [peer.room_id, peer.display_name] as const),
      );
      const title = (room: { id: string; title: string | null }) =>
        peers.get(room.id) ?? room.title ?? "Chat";
      const { rows, hasMore } = await repository.listTasksAcross(
        database,
        userId,
        roomIds,
        {
          status: query.status,
          assigneeId: query.person === "me" ? userId : query.person,
          before: query.cursor,
          limit: CHAT_TASKS_PAGE_SIZE,
        },
      );
      const last = rows[rows.length - 1];
      const titles = new Map(rooms.map((room) => [room.id, title(room)]));
      let summary;
      if (query.cursor === undefined) {
        const counts = await repository.summariseTasks(
          database,
          userId,
          roomIds,
          indiaClock(new Date()).date,
        );
        const people = await repository.getPeople(
          database,
          counts.map((count) => count.assigneeId),
        );
        summary = counts.flatMap((count) => {
          const person = people.find((p) => p.id === count.assigneeId);
          return person
            ? [
                {
                  person: {
                    id: person.id,
                    name: person.display_name,
                    avatarUrl: person.avatar_data_url,
                  },
                  todo: count.todo,
                  doing: count.doing,
                  overdue: count.overdue,
                },
              ]
            : [];
        });
      }
      return {
        items: rows.map((row) => ({
          roomId: row.room_id,
          roomTitle: titles.get(row.room_id) ?? "Chat",
          message: presentMessage(row),
        })),
        nextCursor: hasMore && last ? Number(last.task_row_id) : null,
        ...(summary ? { summary } : {}),
      };
    },
  };
}

export type TasksService = ReturnType<typeof createTasksService>;
