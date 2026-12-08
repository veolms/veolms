import { cacheTags, publishCacheInvalidation } from "@veolms/api-core";
import { SYSTEM_NOTICES_USER_ID } from "@veolms/database";

import type { NoticesSender } from "../../notices/index.ts";
import { createMessagesService } from "../messages/messages.service.ts";
import { encodeChatEvent } from "../realtime/chat-bus.ts";
import { directKey } from "../shared/chat.access.ts";
import { ChatErrors } from "../shared/chat.errors.ts";
import type { ChatRuntime } from "../shared/chat.runtime.ts";

/**
 * The academy's notices chat ("ProCodrr", TA_ROLE_PLAN.md §5): one private
 * chat per person with the notices sender, opened the first time a notice
 * is sent, pinned and already accepted. The sender is a real chat member,
 * so messages, pushes and unread counts work as in any private chat; the
 * person cannot reply, block it or start a new one (chat's own rules).
 */
export function createChatNotices(runtime: ChatRuntime) {
  const { database, repository } = runtime;
  const messages = createMessagesService(runtime);
  const senderId = SYSTEM_NOTICES_USER_ID;

  async function publishBestEffort(payloads: readonly string[]) {
    try {
      await repository.publish(database, payloads);
    } catch {
      // Best effort: the chat list catches up on its next load.
    }
  }

  async function openFor(userId: string): Promise<string> {
    if (userId === senderId) throw ChatErrors.self();
    const key = directKey(userId, senderId);
    let room = await repository.findDirectRoom(database, key);
    let created = false;
    if (!room) {
      const inserted = await repository.insertRoom(database, {
        id: crypto.randomUUID(),
        kind: "direct",
        direct_key: key,
        direct_status: "accepted",
        requested_by: null,
        created_by: senderId,
      });
      room = inserted.room ?? (await repository.findDirectRoom(database, key));
      created = inserted.created;
    }
    if (!room) throw ChatErrors.roomNotFound();
    await repository.ensureMembers(database, [
      { roomId: room.id, userId },
      { roomId: room.id, userId: senderId },
    ]);
    // Deleted from the chat list earlier: a new notice brings it back.
    const member = await repository.findMember(database, room.id, userId);
    if (member && (member.state !== "active" || member.deleted_at)) {
      await repository.updateMember(database, room.id, userId, {
        state: "active",
        deleted_at: null,
      });
    }
    if (created) {
      await repository.updateMember(database, room.id, userId, {
        pinned_at: new Date(),
      });
      await publishBestEffort(
        encodeChatEvent({ type: "added", roomId: room.id, userIds: [userId] }),
      );
    }
    return room.id;
  }

  const sender: NoticesSender = {
    async send(userId, body) {
      const roomId = await openFor(userId);
      const { message } = await messages.send(senderId, roomId, {
        clientId: crypto.randomUUID(),
        body,
      });
      return { roomId, seq: message.seq };
    },

    async edit(roomId, seq, body) {
      await messages.edit(senderId, roomId, seq, body);
    },
  };

  return {
    sender,

    /**
     * The sender's name or picture changed: open chats reload the chat's
     * title and picture, and cached message pages drop the old ones.
     */
    async notifySenderChanged(): Promise<void> {
      const roomIds = await repository.listRoomIdsOfMember(database, senderId);
      for (const roomId of roomIds) {
        await publishBestEffort(
          encodeChatEvent({ type: "room", roomId, eventSeq: 0 }),
        );
      }
      await publishCacheInvalidation(database, [
        cacheTags.user(senderId),
      ]).catch(() => undefined);
    },
  };
}

export type ChatNotices = ReturnType<typeof createChatNotices>;
