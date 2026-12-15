import { CHAT_TASKS_PAGE_SIZE, type ChatTaskStatus } from "@veolms/contracts";

import { encodeChatEvent } from "../realtime/chat-bus.ts";
import { ChatErrors } from "../shared/chat.errors.ts";
import { presentMessage } from "../shared/chat.presenters.ts";
import { createRoomViews } from "../shared/chat.room-views.ts";
import type { ChatRuntime } from "../shared/chat.runtime.ts";

/**
 * Chat tasks (CHAT_TASKS_PLAN.md): mark a message as a task, finish or
 * re-open it, list a chat's tasks. Only in chats where every active member
 * is chat staff (D-3); any member may do any of it (D-1, D-2).
 */
export function createTasksService(runtime: ChatRuntime) {
  const { database, repository, access } = runtime;
  const views = createRoomViews(runtime);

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
   * catches up), then tells both people: the message (its chip) and the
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

  return {
    async make(userId: string, roomId: string, seq: number) {
      await assertTasksAllowed(userId, roomId);
      const row = await loadMessage(roomId, seq);
      if (row.task_seq) return { message: presentMessage(row) };
      await repository.setTask(database, userId, roomId, seq);
      return { message: await publishChange(roomId, seq) };
    },

    async remove(userId: string, roomId: string, seq: number) {
      await assertTasksAllowed(userId, roomId);
      const row = await loadMessage(roomId, seq);
      if (!row.task_seq) return { message: presentMessage(row) };
      await repository.removeTask(database, roomId, seq);
      return { message: await publishChange(roomId, seq) };
    },

    async setDone(userId: string, roomId: string, seq: number, done: boolean) {
      await assertTasksAllowed(userId, roomId);
      const row = await loadMessage(roomId, seq);
      if (!row.task_seq) throw ChatErrors.messageNotFound();
      await repository.setTaskDone(database, userId, roomId, seq, done);
      return { message: await publishChange(roomId, seq) };
    },

    async list(
      userId: string,
      roomId: string,
      query: { status: ChatTaskStatus; cursor?: number | undefined },
    ) {
      await assertTasksAllowed(userId, roomId);
      const { rows, hasMore } = await repository.listTasks(
        database,
        userId,
        roomId,
        {
          done: query.status === "done",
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
  };
}

export type TasksService = ReturnType<typeof createTasksService>;
