import { cacheTags, publishCacheInvalidation } from "@veolms/api-core";
import type {
  AssistantAvatarResponse,
  AssistantProfileRequest,
  AssistantProfileResponse,
  AvatarUploadCompleteRequest,
  AvatarUploadPresignRequest,
  AvatarUploadPresignResponse,
} from "@veolms/contracts";
import {
  VEO_AGENT_USER_ID,
  type Database,
  type DatabaseExecutor,
} from "@veolms/database";
import type { Kysely } from "kysely";

import { findUserById } from "../auth/authentication/authentication.repository.ts";
import type { AuthService } from "../auth/index.ts";
import { hasAcademyPermission } from "../authorization/index.ts";
import type { ChatAssistantBridge } from "../chat/index.ts";
import * as repo from "./veo-agent.repository.ts";

/**
 * The agent's own name and photo (its users row), which admins may change.
 */

/** The name it goes by; "Veo" until somebody changes it. */
export async function veoAgentName(database: DatabaseExecutor) {
  const user = await findUserById(database, VEO_AGENT_USER_ID);
  return user?.display_name ?? "Veo";
}

export async function canEditVeoAgent(
  database: Kysely<Database>,
  userId: string,
): Promise<boolean> {
  const [canManageChat, canUpdateBranding] = await Promise.all([
    hasAcademyPermission(database, userId, "chat.manage"),
    hasAcademyPermission(database, userId, "platform.branding.update"),
  ]);
  return canManageChat || canUpdateBranding;
}

export function createVeoAgentProfileService({
  database,
  chat,
  auth,
}: {
  database: Kysely<Database>;
  chat: ChatAssistantBridge;
  auth: AuthService;
}) {
  /** Open chats and cached profiles show the change at once. */
  async function syncProfileUpdate() {
    try {
      await Promise.all([
        chat.notifyRoomsChanged(await repo.listConversationRoomIds(database)),
        publishCacheInvalidation(database, [cacheTags.user(VEO_AGENT_USER_ID)]),
      ]);
    } catch {
      // Best effort: open tabs and caches catch up on next fetch.
    }
  }

  return {
    presignAvatarUpload(
      input: AvatarUploadPresignRequest,
    ): Promise<AvatarUploadPresignResponse> {
      return auth.presignAvatarUpload(VEO_AGENT_USER_ID, input);
    },

    async completeAvatarUpload(
      input: AvatarUploadCompleteRequest,
    ): Promise<AssistantAvatarResponse> {
      const updated = await auth.completeAvatarUpload(VEO_AGENT_USER_ID, input);
      await syncProfileUpdate();
      return { avatarUrl: updated.avatar_data_url ?? null };
    },

    async removeAvatar(): Promise<AssistantAvatarResponse> {
      await auth.deleteUploadedAvatars(VEO_AGENT_USER_ID, {
        fallbackToDefault: false,
      });
      await syncProfileUpdate();
      return { avatarUrl: null };
    },

    /** Renames the agent everywhere (its chats, push, search). */
    async rename(
      input: AssistantProfileRequest,
    ): Promise<AssistantProfileResponse> {
      const user = await auth.updateProfile(VEO_AGENT_USER_ID, {
        displayName: input.name,
      });
      await syncProfileUpdate();
      return { name: user?.display_name ?? input.name };
    },
  };
}

export type VeoAgentProfileService = ReturnType<
  typeof createVeoAgentProfileService
>;
