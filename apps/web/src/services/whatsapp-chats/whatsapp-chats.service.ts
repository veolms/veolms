import type {
  ReadWhatsAppChatRequest,
  SendWhatsAppChatMessageRequest,
  SendWhatsAppChatTemplateRequest,
  StartWhatsAppChatRequest,
  WhatsAppChat,
  WhatsAppChatListResponse,
  WhatsAppChatMessage,
  WhatsAppChatMessagesResponse,
  WhatsAppChatResponse,
} from "@veolms/contracts";

import { api } from "../../lib/api-client";
import type { WhatsAppChatFilters } from "./whatsapp-chats.keys";

type MessageResponse = { message: WhatsAppChatMessage };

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
    return (await api.get<WhatsAppChatResponse>(chatPath(id))).chat;
  },
  messages(id: string, cursor: string | null) {
    return api.get<WhatsAppChatMessagesResponse>(`${chatPath(id)}/messages`, {
      params: cursor ? { cursor } : {},
    });
  },
  async send(id: string, body: SendWhatsAppChatMessageRequest) {
    return (await api.post<MessageResponse>(`${chatPath(id)}/messages`, body))
      .message;
  },
  async sendTemplate(id: string, body: SendWhatsAppChatTemplateRequest) {
    return (await api.post<MessageResponse>(`${chatPath(id)}/templates`, body))
      .message;
  },
  /** The chat of a number, made if there is none. */
  async start(phoneNo: string): Promise<WhatsAppChat> {
    const body = { phoneNo } satisfies StartWhatsAppChatRequest;
    return (await api.post<WhatsAppChatResponse>(ROOT, body)).chat;
  },
  read(id: string, body: ReadWhatsAppChatRequest) {
    return api.post<unknown>(`${chatPath(id)}/read`, body);
  },
};
