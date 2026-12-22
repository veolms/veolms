import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type {
  AssistantAvatarResponse,
  AssistantProfileResponse,
  AvatarUploadPresignRequest,
  AvatarUploadPresignResponse,
} from "@veolms/contracts";

import api from "../../lib/api-client";
import {
  resolveAvatarUploadContentType,
  uploadToPresignedAvatarUrl,
} from "../auth/auth.service";
import { chatKeys } from "./chat.keys";

/** A chat bot's name and photo (Claude at "/assistant", Veo at "/veo-agent"). */
export const botProfileService = (base: "/assistant" | "/veo-agent") => ({
  rename: (name: string) =>
    api.patch<AssistantProfileResponse>(`${base}/profile`, { name }),

  uploadAvatarPhoto: async (file: File): Promise<AssistantAvatarResponse> => {
    const contentType = resolveAvatarUploadContentType(file);
    if (!contentType) {
      throw new Error("Choose a JPEG, PNG, WebP, or GIF image.");
    }
    const payload: AvatarUploadPresignRequest = {
      contentType,
      fileSize: file.size,
    };
    const { uploadId, uploadUrl } = await api.post<AvatarUploadPresignResponse>(
      `${base}/avatar/presign`,
      payload,
    );
    await uploadToPresignedAvatarUrl(uploadUrl, file, contentType);
    return api.post<AssistantAvatarResponse>(`${base}/avatar/complete`, {
      ...payload,
      uploadId,
    });
  },

  removeAvatarPhoto: (): Promise<AssistantAvatarResponse> =>
    api.delete<AssistantAvatarResponse>(`${base}/avatar`),
});

/** Puts a bot's new name or photo in its info and refreshes the chats. */
export async function syncBotProfile(
  queryClient: QueryClient,
  infoKey: QueryKey,
  field: "assistant" | "agent",
  patch: { name?: string; avatarUrl?: string | null },
) {
  queryClient.setQueryData<Record<string, object | null> | null>(
    infoKey,
    (current) =>
      current?.[field]
        ? { ...current, [field]: { ...current[field], ...patch } }
        : current,
  );
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: infoKey }),
    queryClient.invalidateQueries({ queryKey: chatKeys.rooms() }),
    queryClient.invalidateQueries({ queryKey: [...chatKeys.all, "room"] }),
    queryClient.invalidateQueries({ queryKey: [...chatKeys.all, "messages"] }),
  ]);
}
