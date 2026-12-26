import { config } from "../../config.ts";
import { createDirectService } from "../chat/direct/direct.service.ts";
import { encodeChatEvent } from "../chat/realtime/chat-bus.ts";
import { presentMessage } from "../chat/shared/chat.presenters.ts";
import { createRoomViews } from "../chat/shared/chat.room-views.ts";
import type { ChatRuntime } from "../chat/shared/chat.runtime.ts";

/** What happened to a task that came from a chat message. */
export interface TaskChange {
  kind: "created" | "updated" | "forwarded" | "deleted";
  taskId: string;
  title: string;
  actorId: string;
  /** The chat message it came from, while it still exists. */
  roomId: string | null;
  seq: number | null;
  /** For a forward: the person it went to. */
  assigneeId?: string;
  /** For a delete: chat rooms that held a forward card before cascade delete. */
  forwardRoomIds?: string[];
}

/**
 * Keeps chat in step with the Tasks module (TASK_MODULE_PLAN.md 3.3): when a
 * task changes, the message it came from gets a new change number so its
 * chip catches up on every device, and a forward leaves a card in the new
 * assignee's chat with the person forwarding. Best effort: the task is
 * already saved, so chat trouble never fails the change.
 */
export function createTaskChatSync(runtime: ChatRuntime) {
  const { database, repository } = runtime;
  const views = createRoomViews(runtime);
  const direct = createDirectService(runtime);

  async function touch(roomId: string, seq: number) {
    await repository.changeMessage(database, roomId, seq, { kind: "touch" });
    const row = await repository.findMessage(database, roomId, seq);
    if (!row || row.deleted_at) return;
    const message = presentMessage(row);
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
  }

  async function refreshForwardRooms(
    taskId: string,
    excludeRoomIds: ReadonlySet<string>,
    explicitRoomIds?: readonly string[],
  ) {
    const roomIds =
      explicitRoomIds ??
      (
        await database
          .selectFrom("task_forward_cards")
          .select("room_id")
          .where("task_id", "=", taskId)
          .execute()
      ).map((row) => row.room_id);
    const targets = [...new Set(roomIds)].filter(
      (id) => !excludeRoomIds.has(id),
    );
    if (targets.length === 0) return;
    await repository.publish(
      database,
      targets.flatMap((roomId) =>
        encodeChatEvent({
          type: "room",
          roomId,
          eventSeq: 0,
        }),
      ),
    );
  }

  /** "Bhupesh forwarded you a task", in their private chat, with a link. */
  async function forwardCard(change: TaskChange): Promise<string | null> {
    if (!change.assigneeId) return null;
    const opened = await direct.start(
      change.actorId,
      change.assigneeId,
      undefined,
      { teamToTeam: true },
    );
    const roomId = opened.room.id;
    const ctx = await views.assertCanRead(database, change.actorId, roomId);
    const link = `${new URL(config.WEB_URL).origin}/tasks/${change.taskId}`;
    const result = await repository.sendMessage(database, {
      roomId,
      id: crypto.randomUUID(),
      senderId: change.actorId,
      senderRole: ctx.role,
      clientId: null,
      kind: "text",
      body: `Task #${change.taskId} forwarded to you: ${change.title}\n${link}`,
      replyToSeq: null,
      mentions: [],
      mentionAll: false,
      exemptLimits: true,
      maxBeforeAccept: null,
    });
    if (result.outcome !== "sent" || result.message_seq === null) return null;
    await database
      .insertInto("task_forward_cards")
      .values({
        task_id: change.taskId,
        room_id: roomId,
        message_seq: String(result.message_seq),
      })
      .onConflict((oc) =>
        oc.columns(["task_id", "room_id"]).doUpdateSet({
          message_seq: String(result.message_seq),
        }),
      )
      .execute();
    const row = await repository.findMessage(
      database,
      roomId,
      Number(result.message_seq),
    );
    if (!row) return roomId;
    const card = presentMessage(row);
    await repository.publish(database, [
      ...encodeChatEvent({
        type: "message",
        roomId,
        seq: card.seq,
        eventSeq: card.eventSeq,
        json: JSON.stringify(card),
      }),
      ...encodeChatEvent({
        type: "room",
        roomId,
        eventSeq: card.eventSeq,
      }),
    ]);
    // A chat between two team members that was still a request is now open for
    // both, whoever had asked. Someone who left the team can still forward a
    // task they own; their request keeps waiting for an answer.
    if (opened.room.directStatus === "requested") {
      const { actorId, assigneeId } = change;
      const accepted = await database.transaction().execute(async (trx) => {
        await repository.lockRoom(trx, roomId);
        const blocks = await repository.blocksBetween(trx, actorId, assigneeId);
        if (blocks.length > 0) return undefined;
        if (!(await runtime.access.bothOnTeamNow(trx, actorId, assigneeId))) {
          return undefined;
        }
        return await repository.acceptDirectRequest(trx, roomId);
      });
      if (accepted) {
        await repository.publish(
          database,
          encodeChatEvent({
            type: "room",
            roomId,
            eventSeq: Number(accepted.last_event_seq),
          }),
        );
      }
    }
    return roomId;
  }

  return {
    async changed(change: TaskChange): Promise<void> {
      try {
        const refreshed = new Set<string>();
        if (change.roomId && change.seq !== null) {
          await touch(change.roomId, change.seq);
          refreshed.add(change.roomId);
        }
        if (change.kind === "forwarded") {
          const forwardedRoomId = await forwardCard(change);
          if (forwardedRoomId) refreshed.add(forwardedRoomId);
        }
        if (change.kind === "updated" || change.kind === "deleted") {
          await refreshForwardRooms(
            change.taskId,
            refreshed,
            change.forwardRoomIds,
          );
        }
      } catch (error) {
        runtime.logger.warn(
          { err: error, taskId: change.taskId },
          "Chat did not catch up with a task change",
        );
      }
    },
  };
}

export type TaskChatSync = ReturnType<typeof createTaskChatSync>;
