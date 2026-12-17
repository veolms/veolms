import {
  CHAT_TASK_TITLE_MAX_CHARS,
  CHAT_TASKS_PAGE_SIZE,
  type ChatAllTasksQuery,
  type ChatTaskCreateRequest,
  type ChatTaskStatus,
  type ChatTaskUpdateRequest,
} from "@veolms/contracts";

import { createOutboxService } from "../../../events/outbox.service.ts";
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
      if (assigneeId) {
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
      if (input.assigneeId) {
        assertMember(
          await repository.listActiveMemberIds(database, roomId),
          input.assigneeId,
        );
      }
      assertRealDay(input.dueOn);
      const title = input.title ?? row.task_title ?? "";
      const statusChanged =
        input.status !== undefined && input.status !== row.task_status;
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
      const message = await publishChange(roomId, seq);
      if (statusChanged && input.status) {
        const actor = await nameOf(userId);
        await postLine(
          userId,
          ctx,
          roomId,
          input.status === "done"
            ? `${actor} marked '${inLine(title)}' done`
            : `${actor} moved '${inLine(title)}' to ${STATUS_WORDS[input.status]}`,
        );
      }
      if (assigneeChanged) {
        await assignLine(userId, ctx, roomId, title, input.assigneeId ?? null);
        if (input.assigneeId) {
          await notifyAssigned(userId, ctx, input.assigneeId, title, seq);
        }
      }
      return { message };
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
        nextCursor: hasMore && last ? Number(last.task_id) : null,
        ...(summary ? { summary } : {}),
      };
    },
  };
}

export type TasksService = ReturnType<typeof createTasksService>;
