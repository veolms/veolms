import type {
  AssistantCardListResponse,
  AssistantCardResponse,
  AssistantConversationResponse,
  AssistantInfoResponse,
  AssistantOptionsRequest,
  AssistantOptionsResponse,
} from "@veolms/contracts";

import api from "../../lib/api-client";
import { botProfileService } from "../chat/bot-profile";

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

  ...botProfileService("/assistant"),

  stopCard: (cardId: string) =>
    api.post<AssistantCardResponse>(`/assistant/cards/${cardId}/stop`, {}),
};
