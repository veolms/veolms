import type {
  AssistantAvatarResponse,
  AssistantCardListResponse,
  AssistantCardResponse,
  AssistantConversationResponse,
  AssistantInfoResponse,
  AssistantOptionsRequest,
  AssistantOptionsResponse,
  AssistantProfileResponse,
  AvatarUploadPresignRequest,
  AvatarUploadPresignResponse,
} from "@veolms/contracts";

import api from "../../lib/api-client";
import {
  resolveAvatarUploadContentType,
  uploadToPresignedAvatarUrl,
} from "../auth/auth.service";

/** The chat assistant ("Claude") for admins and instructors. */
export const assistantService = {
  getInfo: () => api.get<AssistantInfoResponse>("/assistant"),

  openConversation: () =>
    api.post<AssistantConversationResponse>("/assistant/conversation", {}),

  listCards: (roomId: string, fromSeq?: number) =>
    api.get<AssistantCardListResponse>(
      `/assistant/cards?roomId=${encodeURIComponent(roomId)}${
        fromSeq ? `&fromSeq=${fromSeq}` : ""
      }`,
    ),

  getCard: (cardId: string) =>
    api.get<AssistantCardResponse>(`/assistant/cards/${cardId}`),

  setOptions: (input: AssistantOptionsRequest) =>
    api.patch<AssistantOptionsResponse>("/assistant/options", input),

  rename: (name: string) =>
    api.patch<AssistantProfileResponse>("/assistant/profile", { name }),

  stopCard: (cardId: string) =>
    api.post<AssistantCardResponse>(`/assistant/cards/${cardId}/stop`, {}),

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
      "/assistant/avatar/presign",
      payload,
    );
    await uploadToPresignedAvatarUrl(uploadUrl, file, contentType);
    return api.post<AssistantAvatarResponse>("/assistant/avatar/complete", {
      ...payload,
      uploadId,
    });
  },

  removeAvatarPhoto: (): Promise<AssistantAvatarResponse> =>
    api.delete<AssistantAvatarResponse>("/assistant/avatar"),
};
