import type {
  ReadWhatsAppChatRequest,
  SendWhatsAppChatMessageRequest,
  SendWhatsAppChatTemplateRequest,
  WhatsAppChat,
  WhatsAppChatListResponse,
  WhatsAppChatMessage,
  WhatsAppChatMessagesResponse,
} from "@veolms/contracts";

import { api } from "../../lib/api-client";
import type { WhatsAppChatFilters } from "./whatsapp-chats.keys";

const ROOT = "/whatsapp/chats";
const chatPath = (id: string) => `${ROOT}/${encodeURIComponent(id)}`;

export const whatsAppChatService = {
  list(filters: WhatsAppChatFilters, cursor: string | null) {
    return api.get<WhatsAppChatListResponse>(ROOT, {
      params: {
        filter: filters.filter,
        ...(filters.search ? { search: filters.search } : {}),
        ...(cursor ? { cursor } : {}),
      },
    });
  },
  async chat(id: string): Promise<WhatsAppChat> {
    return (await api.get<{ chat: WhatsAppChat }>(chatPath(id))).chat;
  },
  messages(id: string, cursor: string | null) {
    return api.get<WhatsAppChatMessagesResponse>(`${chatPath(id)}/messages`, {
      params: cursor ? { cursor } : {},
    });
  },
  async send(id: string, body: SendWhatsAppChatMessageRequest) {
    return (
      await api.post<{ message: WhatsAppChatMessage }>(
        `${chatPath(id)}/messages`,
        body,
      )
    ).message;
  },
  async sendTemplate(id: string, body: SendWhatsAppChatTemplateRequest) {
    return (
      await api.post<{ message: WhatsAppChatMessage }>(
        `${chatPath(id)}/templates`,
        body,
      )
    ).message;
  },
  read(id: string, body: ReadWhatsAppChatRequest) {
    return api.post<unknown>(`${chatPath(id)}/read`, body);
  },
};
