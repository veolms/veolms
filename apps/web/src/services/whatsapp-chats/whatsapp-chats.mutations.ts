import {
  useMutation,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import type {
  SendWhatsAppChatTemplateRequest,
  WhatsAppChat,
  WhatsAppChatListResponse,
  WhatsAppChatMessage,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { whatsAppChatKeys } from "./whatsapp-chats.keys";
import { addSentWhatsAppMessage } from "./whatsapp-chats.outbox";
import { whatsAppChatService as service } from "./whatsapp-chats.service";

/** Read (the whole team), or back among the unread ones. */
export function useReadWhatsAppChat() {
  const client = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; unread?: boolean }>({
    mutationFn: ({ id, unread = false }) => service.read(id, { unread }),
    onMutate: ({ id, unread }) => {
      const change = (chat: WhatsAppChat): WhatsAppChat =>
        chat.id === id
          ? { ...chat, unreadCount: unread ? Math.max(1, chat.unreadCount) : 0 }
          : chat;
      client.setQueriesData<InfiniteData<WhatsAppChatListResponse>>(
        { queryKey: whatsAppChatKeys.lists() },
        (data) =>
          data && {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              chats: page.chats.map(change),
            })),
          },
      );
      client.setQueryData<WhatsAppChat>(
        whatsAppChatKeys.chat(id),
        (chat) => chat && change(chat),
      );
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: whatsAppChatKeys.lists() });
      void client.invalidateQueries({ queryKey: whatsAppChatKeys.summary() });
    },
  });
}

export function useSendWhatsAppChatTemplate(chatId: string) {
  const client = useQueryClient();
  return useMutation<
    WhatsAppChatMessage,
    ApiError,
    SendWhatsAppChatTemplateRequest
  >({
    mutationFn: (body) => service.sendTemplate(chatId, body),
    onSuccess: (message) => addSentWhatsAppMessage(client, chatId, message),
  });
}

/** Opens the conversation with a number, new or not. */
export function useStartWhatsAppChat() {
  const client = useQueryClient();
  return useMutation<WhatsAppChat, ApiError, string>({
    mutationFn: (phoneNo) => service.start(phoneNo),
    onSuccess: (chat) => {
      client.setQueryData(whatsAppChatKeys.chat(chat.id), chat);
    },
  });
}
