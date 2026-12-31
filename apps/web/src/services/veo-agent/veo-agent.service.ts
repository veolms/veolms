import type {
  VeoAgentCardListResponse,
  VeoAgentCardResponse,
  VeoAgentEditRequest,
  VeoAgentFeatureId,
  VeoAgentFeatureMode,
  VeoAgentFeaturesResponse,
  VeoAgentInfoResponse,
  VeoAgentReplyDraftResponse,
  VeoAgentSupportPrefill,
  VeoAgentSupportTicketRequest,
  VeoAgentSupportTicketResponse,
  VeoHelpAnswersResponse,
  VeoHelpAnswerText,
} from "@veolms/contracts";

import api from "../../lib/api-client";
import { botProfileService } from "../chat/bot-profile";

const HELP = "/veo-agent/help-answers";

/** The Veo Agent: makes tasks and support tickets from plain messages. */
export const veoAgentService = {
  ...botProfileService("/veo-agent"),

  getInfo: () => api.get<VeoAgentInfoResponse>("/veo-agent"),

  listFeatures: () => api.get<VeoAgentFeaturesResponse>("/veo-agent/features"),

  setFeature: (input: {
    feature: VeoAgentFeatureId;
    mode: VeoAgentFeatureMode;
  }) =>
    api.put<VeoAgentFeaturesResponse>(`/veo-agent/features/${input.feature}`, {
      mode: input.mode,
    }),

  listHelp: () => api.get<VeoHelpAnswersResponse>(HELP),
  addHelp: (draft: VeoHelpAnswerText) =>
    api.post<VeoHelpAnswersResponse>(HELP, draft),
  addHelpStarters: () =>
    api.post<VeoHelpAnswersResponse>(`${HELP}/starters`, {}),
  saveHelp: (input: {
    id: string;
    version: number;
    draft: VeoHelpAnswerText;
  }) =>
    api.put<VeoHelpAnswersResponse>(`${HELP}/${input.id}`, {
      version: input.version,
      draft: input.draft,
    }),
  approveHelp: (input: { id: string; version: number }) =>
    api.post<VeoHelpAnswersResponse>(`${HELP}/${input.id}/approve`, {
      version: input.version,
    }),
  withdrawHelp: (id: string) =>
    api.post<VeoHelpAnswersResponse>(`${HELP}/${id}/withdraw`, {}),
  removeHelp: (id: string) =>
    api.delete<VeoHelpAnswersResponse>(`${HELP}/${id}`),

  /** `noticeSeen`: they were told here that the team may read the chat. */
  openConversation: (noticeSeen?: boolean) =>
    api.post<{ roomId: string }>(
      "/veo-agent/conversation",
      noticeSeen ? { noticeSeen: true } : {},
    ),

  listCards: (roomId: string) =>
    api.get<VeoAgentCardListResponse>(
      `/veo-agent/cards?roomId=${encodeURIComponent(roomId)}`,
    ),

  confirm: (cardId: string, version: number) =>
    api.post<VeoAgentCardResponse>(`/veo-agent/cards/${cardId}/confirm`, {
      version,
    }),

  cancel: (cardId: string) =>
    api.post<VeoAgentCardResponse>(`/veo-agent/cards/${cardId}/cancel`, {}),

  undo: (cardId: string) =>
    api.post<VeoAgentCardResponse>(`/veo-agent/cards/${cardId}/undo`, {}),

  keepTogether: (cardId: string) =>
    api.post<VeoAgentCardResponse>(
      `/veo-agent/cards/${cardId}/keep-together`,
      {},
    ),

  retry: (cardId: string) =>
    api.post<VeoAgentCardResponse>(`/veo-agent/cards/${cardId}/retry`, {}),

  draftReply: (ticketId: string) =>
    api.post<VeoAgentReplyDraftResponse>(
      `/veo-agent/tickets/${ticketId}/draft-reply`,
      {},
    ),

  getSupportPrefill: (cardId: string) =>
    api.get<VeoAgentSupportPrefill>(
      `/veo-agent/cards/${cardId}/support-prefill`,
    ),

  sendSupportForm: (cardId: string, body: VeoAgentSupportTicketRequest) =>
    api.post<VeoAgentSupportTicketResponse>(
      `/veo-agent/cards/${cardId}/support-ticket`,
      body,
    ),

  answer: (cardId: string, optionId: string) =>
    api.post<VeoAgentCardResponse>(`/veo-agent/cards/${cardId}/answer`, {
      optionId,
    }),

  edit: (cardId: string, body: VeoAgentEditRequest) =>
    api.patch<VeoAgentCardResponse>(`/veo-agent/cards/${cardId}`, body),
};
