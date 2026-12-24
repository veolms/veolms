/**
 * Words on their way: shown at once, sent one after another per chat, and
 * kept here (not in the query cache, which a refetch replaces) until the
 * server has them.
 */
import {
  useQueryClient,
  type QueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import type {
  WhatsAppChatMessage,
  WhatsAppChatMessagesResponse,
} from "@veolms/contracts";
import { useCallback, useSyncExternalStore } from "react";

import { getApiError } from "../../lib/api-error";
import { whatsAppChatKeys } from "./whatsapp-chats.keys";
import { whatsAppChatService } from "./whatsapp-chats.service";

export interface OutgoingWhatsAppMessage {
  clientId: string;
  text: string;
  at: string;
  /** Set when it did not go: why. */
  error?: string;
}

const NONE: OutgoingWhatsAppMessage[] = [];
let outbox: Record<string, OutgoingWhatsAppMessage[]> = {};
const queues = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function write(
  chatId: string,
  change: (items: OutgoingWhatsAppMessage[]) => OutgoingWhatsAppMessage[],
) {
  outbox = { ...outbox, [chatId]: change(outbox[chatId] ?? NONE) };
  for (const listener of listeners) listener();
}

/** Puts what the server answered among the chat's messages. */
export function addSentWhatsAppMessage(
  client: QueryClient,
  chatId: string,
  message: WhatsAppChatMessage,
) {
  client.setQueryData<InfiniteData<WhatsAppChatMessagesResponse>>(
    whatsAppChatKeys.messages(chatId),
    (data) => {
      const [newest, ...older] = data?.pages ?? [];
      if (!data || !newest) return data;
      const others = newest.messages.filter((item) => item.id !== message.id);
      return {
        ...data,
        pages: [{ ...newest, messages: [message, ...others] }, ...older],
      };
    },
  );
  void client.invalidateQueries({ queryKey: whatsAppChatKeys.lists() });
  void client.invalidateQueries({ queryKey: whatsAppChatKeys.chat(chatId) });
}

function post(
  client: QueryClient,
  chatId: string,
  item: OutgoingWhatsAppMessage,
) {
  const next = (queues.get(chatId) ?? Promise.resolve()).then(async () => {
    try {
      const message = await whatsAppChatService.send(chatId, {
        clientId: item.clientId,
        text: item.text,
      });
      addSentWhatsAppMessage(client, chatId, message);
      write(chatId, (items) =>
        items.filter((other) => other.clientId !== item.clientId),
      );
    } catch (failure) {
      const error = getApiError(failure).message;
      write(chatId, (items) =>
        items.map((other) =>
          other.clientId === item.clientId ? { ...other, error } : other,
        ),
      );
      // The window may have closed meanwhile.
      void client.invalidateQueries({
        queryKey: whatsAppChatKeys.chat(chatId),
      });
    }
  });
  queues.set(chatId, next);
}

export function useWhatsAppOutbox(chatId: string) {
  const client = useQueryClient();
  const outgoing = useSyncExternalStore(
    subscribe,
    () => outbox[chatId] ?? NONE,
    () => NONE,
  );
  const send = useCallback(
    (text: string) => {
      const item = {
        clientId: crypto.randomUUID(),
        text,
        at: new Date().toISOString(),
      };
      write(chatId, (items) => [...items, item]);
      post(client, chatId, item);
    },
    [client, chatId],
  );
  /** Sent again with the same id: had it gone after all, it goes once. */
  const retry = useCallback(
    (clientId: string) => {
      const item = outbox[chatId]?.find((other) => other.clientId === clientId);
      if (!item) return;
      const again = { clientId, text: item.text, at: item.at };
      write(chatId, (items) =>
        items.map((other) => (other.clientId === clientId ? again : other)),
      );
      post(client, chatId, again);
    },
    [client, chatId],
  );
  return { outgoing, send, retry };
}
