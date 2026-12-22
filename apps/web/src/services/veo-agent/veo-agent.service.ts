import type {
  VeoAgentCardListResponse,
  VeoAgentCardResponse,
  VeoAgentEditRequest,
  VeoAgentInfoResponse,
} from "@veolms/contracts";

import api from "../../lib/api-client";
import { botProfileService } from "../chat/bot-profile";

/** The Veo Agent: makes tasks and support tickets from plain messages. */
export const veoAgentService = {
  ...botProfileService("/veo-agent"),

  getInfo: () => api.get<VeoAgentInfoResponse>("/veo-agent"),

  openConversation: () =>
    api.post<{ roomId: string }>("/veo-agent/conversation", {}),

  listCards: (roomId: string) =>
    api.get<VeoAgentCardListResponse>(
      `/veo-agent/cards?roomId=${encodeURIComponent(roomId)}`,
    ),

  confirm: (cardId: string) =>
    api.post<VeoAgentCardResponse>(`/veo-agent/cards/${cardId}/confirm`, {}),

  cancel: (cardId: string) =>
    api.post<VeoAgentCardResponse>(`/veo-agent/cards/${cardId}/cancel`, {}),

  undo: (cardId: string) =>
    api.post<VeoAgentCardResponse>(`/veo-agent/cards/${cardId}/undo`, {}),

  retry: (cardId: string) =>
    api.post<VeoAgentCardResponse>(`/veo-agent/cards/${cardId}/retry`, {}),

  answer: (cardId: string, optionId: string) =>
    api.post<VeoAgentCardResponse>(`/veo-agent/cards/${cardId}/answer`, {
      optionId,
    }),

  edit: (cardId: string, body: VeoAgentEditRequest) =>
    api.patch<VeoAgentCardResponse>(`/veo-agent/cards/${cardId}`, body),
};
