import type { WhatsAppChatListQuery } from "@veolms/contracts";

export type WhatsAppChatFilters = Pick<
  WhatsAppChatListQuery,
  "filter" | "search"
>;

export const whatsAppChatKeys = {
  all: ["whatsapp-chats"] as const,
  summary: () => [...whatsAppChatKeys.all, "summary"] as const,
  lists: () => [...whatsAppChatKeys.all, "list"] as const,
  list: (filters: WhatsAppChatFilters) =>
    [...whatsAppChatKeys.lists(), filters] as const,
  chat: (id: string) => [...whatsAppChatKeys.all, "chat", id] as const,
  messages: (id: string) => [...whatsAppChatKeys.all, "messages", id] as const,
};
