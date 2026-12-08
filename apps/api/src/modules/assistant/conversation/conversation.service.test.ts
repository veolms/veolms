import assert from "node:assert/strict";
import { test } from "node:test";

import { CLAUDE_ASSISTANT_USER_ID } from "@veolms/database";

import type { AssistantRuntime } from "../shared/assistant.runtime.ts";
import { createConversationService } from "./conversation.service.ts";

function makeRuntime(overrides?: {
  avatarUrl?: string | null;
  rooms?: string[];
  canUse?: boolean;
}) {
  let storedAvatar = overrides?.avatarUrl ?? null;
  const notifiedRooms: string[][] = [];
  const invalidatedTags: string[][] = [];
  const deleteCalls: Array<{
    userId: string;
    options?: { fallbackToDefault?: boolean };
  }> = [];

  const runtime = {
    database: {} as AssistantRuntime["database"],
    repository: {
      findConversationByUser: async () => ({
        room_id: "00000000-0000-4000-a000-000000000101",
      }),
      findHeartbeat: async () => ({
        seen_at: new Date(),
        info: null,
      }),
      listConversations: async () =>
        (overrides?.rooms ?? ["room-1", "room-2"]).map((room_id) => ({
          room_id,
          user_id: "user-1",
          delivered_seq: 0,
        })),
    } as unknown as AssistantRuntime["repository"],
    chat: {
      canUseAssistant: async () => overrides?.canUse ?? true,
      notifyRoomsChanged: async (roomIds: readonly string[]) => {
        notifiedRooms.push([...roomIds]);
      },
    } as unknown as AssistantRuntime["chat"],
    auth: {
      findUserById: async () => ({
        id: CLAUDE_ASSISTANT_USER_ID,
        display_name: "Claude",
        avatar_data_url: storedAvatar,
      }),
      presignAvatarUpload: async (
        userId: string,
        input: { contentType: string; fileSize: number },
      ) => ({
        uploadId: `${userId}:${input.contentType}:${input.fileSize}`,
        uploadUrl: "https://uploads.example/presigned",
      }),
      completeAvatarUpload: async (userId: string) => {
        storedAvatar = `https://cdn.example/public/avatars/${userId}--up/160.webp`;
        return {
          id: userId,
          avatar_data_url: storedAvatar,
        };
      },
      deleteUploadedAvatars: async (
        userId: string,
        options?: { fallbackToDefault?: boolean },
      ) => {
        deleteCalls.push({ userId, ...(options ? { options } : {}) });
        storedAvatar = null;
        return { id: userId, avatar_data_url: null };
      },
    } as unknown as AssistantRuntime["auth"],
  } satisfies AssistantRuntime;

  return {
    runtime,
    notifiedRooms,
    invalidatedTags,
    deleteCalls,
    getStoredAvatar: () => storedAvatar,
  };
}

await test("assistant info includes current avatarUrl and canEditAvatar right", async () => {
  const { runtime } = makeRuntime({
    avatarUrl: "https://cdn.example/public/avatars/claude/160.webp",
  });

  const adminService = createConversationService(runtime, {
    canEditAvatar: async () => true,
  });
  const instructorService = createConversationService(runtime, {
    canEditAvatar: async () => false,
  });

  const adminInfo = await adminService.info("admin-1");
  assert.equal(
    adminInfo.assistant?.avatarUrl,
    "https://cdn.example/public/avatars/claude/160.webp",
  );
  assert.equal(adminInfo.canEditAvatar, true);

  const instructorInfo = await instructorService.info("inst-1");
  assert.equal(instructorInfo.canEditAvatar, false);
});

await test("completing or removing assistant avatar updates Claude without DiceBear fallback and notifies active rooms", async () => {
  const { runtime, notifiedRooms, invalidatedTags, deleteCalls } = makeRuntime({
    rooms: ["room-a", "room-b"],
  });
  const service = createConversationService(runtime, {
    canEditAvatar: async () => true,
    publishInvalidation: async (tags) => {
      invalidatedTags.push([...tags]);
    },
  });

  const presign = await service.presignAvatarUpload({
    contentType: "image/webp",
    fileSize: 1234,
  });
  assert.equal(presign.uploadUrl, "https://uploads.example/presigned");

  const completed = await service.completeAvatarUpload({
    uploadId: "00000000-0000-4000-a000-000000000999",
    contentType: "image/webp",
    fileSize: 1234,
  });
  assert.equal(
    completed.avatarUrl,
    `https://cdn.example/public/avatars/${CLAUDE_ASSISTANT_USER_ID}--up/160.webp`,
  );

  const removed = await service.removeAvatar();
  assert.equal(removed.avatarUrl, null);
  assert.deepEqual(deleteCalls, [
    { userId: CLAUDE_ASSISTANT_USER_ID, options: { fallbackToDefault: false } },
  ]);
  assert.deepEqual(notifiedRooms, [
    ["room-a", "room-b"],
    ["room-a", "room-b"],
  ]);
  assert.equal(invalidatedTags.length, 2);
});
