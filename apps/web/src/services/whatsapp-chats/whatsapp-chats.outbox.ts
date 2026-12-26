/**
 * Words on their way: shown at once, sent one after another per chat, and
 * kept here (not in the query cache, which a refetch replaces) and on the
 * device until the server has them.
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
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { getApiError } from "../../lib/api-error";
import { authStore, useAuthStore } from "../../store/auth.store";
import {
  changeKeptMessages,
  readKeptMessages,
  type OutgoingWhatsAppMessage,
} from "./whatsapp-chats.kept";
import { whatsAppChatKeys } from "./whatsapp-chats.keys";
import { whatsAppChatService } from "./whatsapp-chats.service";

export type { OutgoingWhatsAppMessage };

/** Older than this, a kept message waits for Retry instead of going by itself. */
const RESEND_WITHIN_MS = 24 * 60 * 60_000;
const NONE: OutgoingWhatsAppMessage[] = [];
/** Whose messages are in memory. */
let owner: string | null = null;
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

/** Gone from here and from the device: the server has it. */
function settle(userId: string, chatId: string, clientId: string) {
  write(chatId, (items) => items.filter((item) => item.clientId !== clientId));
  changeKeptMessages(userId, (items) =>
    items.filter((item) => item.clientId !== clientId),
  );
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
  userId: string,
  chatId: string,
  item: OutgoingWhatsAppMessage,
) {
  const next = (queues.get(chatId) ?? Promise.resolve()).then(async () => {
    // Never sent as whoever signed in after it was written.
    if (authStore.getState().user?.id !== userId) return;
    try {
      const message = await whatsAppChatService.send(chatId, {
        clientId: item.clientId,
        text: item.text,
      });
      addSentWhatsAppMessage(client, chatId, message);
      settle(userId, chatId, item.clientId);
    } catch (failure) {
      const error = getApiError(failure).message;
      write(chatId, (items) =>
        items.map((other) =>
          other.clientId === item.clientId ? { ...other, error } : other,
        ),
      );
      changeKeptMessages(userId, (items) =>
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

/** Brings back what an earlier visit left unsent, and sends it in order. */
async function restore(client: QueryClient, userId: string) {
  if (owner === userId) return;
  owner = userId;
  outbox = {};
  for (const { chatId, ...kept } of await readKeptMessages(userId)) {
    const stale = Date.now() - Date.parse(kept.at) > RESEND_WITHIN_MS;
    const item = stale && !kept.error ? { ...kept, error: "Not sent." } : kept;
    // Typed since this load: already here and on its way.
    if (outbox[chatId]?.some((other) => other.clientId === item.clientId))
      continue;
    write(chatId, (items) => [...items, item]);
    if (!item.error) post(client, userId, chatId, item);
  }
}

export function useRestoreWhatsAppOutbox() {
  const client = useQueryClient();
  const userId = useAuthStore((state) => state.user?.id ?? null);
  useEffect(() => {
    if (userId) void restore(client, userId);
  }, [client, userId]);
  return userId;
}

/** `arrived`: the chat's messages as the server has them. */
export function useWhatsAppOutbox(
  chatId: string,
  arrived: WhatsAppChatMessage[],
) {
  const client = useQueryClient();
  const userId = useRestoreWhatsAppOutbox();
  const outgoing = useSyncExternalStore(
    subscribe,
    () => outbox[chatId] ?? NONE,
    () => NONE,
  );

  // Sent from another tab, or answered too late to be heard: no ghost stays.
  useEffect(() => {
    if (!userId) return;
    const ids = new Set(arrived.map((message) => message.clientId));
    for (const item of outgoing) {
      if (ids.has(item.clientId)) settle(userId, chatId, item.clientId);
    }
  }, [arrived, outgoing, userId, chatId]);

  const send = useCallback(
    (text: string) => {
      if (!userId) return;
      const item = {
        clientId: crypto.randomUUID(),
        text,
        at: new Date().toISOString(),
      };
      write(chatId, (items) => [...items, item]);
      changeKeptMessages(userId, (items) => [...items, { ...item, chatId }]);
      post(client, userId, chatId, item);
    },
    [client, userId, chatId],
  );
  /** Sent again with the same id: had it gone after all, it goes once. */
  const retry = useCallback(
    (clientId: string) => {
      const item = outbox[chatId]?.find((other) => other.clientId === clientId);
      if (!item || !userId) return;
      const again = { clientId, text: item.text, at: item.at };
      write(chatId, (items) =>
        items.map((other) => (other.clientId === clientId ? again : other)),
      );
      changeKeptMessages(userId, (items) =>
        items.map((other) =>
          other.clientId === clientId ? { ...again, chatId } : other,
        ),
      );
      post(client, userId, chatId, again);
    },
    [client, userId, chatId],
  );
  return { outgoing, send, retry };
}
