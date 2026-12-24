import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import type { WhatsAppChat, WhatsAppChatListResponse } from "@veolms/contracts";
import { useMemo } from "react";

import type { ApiError } from "../../lib/api-error";
import {
  whatsAppChatKeys,
  type WhatsAppChatFilters,
} from "./whatsapp-chats.keys";
import { whatsAppChatService as service } from "./whatsapp-chats.service";

/** The fallback while a WhatsApp page is open and the stream says nothing. */
const REFRESH_MS = 30_000;
/** A list scrolled further back than this is not read again on the timer. */
const LIVE_PAGES = 4;

const live = {
  staleTime: 0,
  refetchOnMount: "always",
  refetchOnWindowFocus: "always",
} as const;
const firstCursor: string | null = null;

const refreshPages = (query: { state: { data: unknown } }) => {
  const data = query.state.data as InfiniteData<unknown> | undefined;
  return (data?.pages.length ?? 0) > LIVE_PAGES ? false : REFRESH_MS;
};

/** A new row moves the pages along: each one is shown once. */
function byId<T extends { id: string }>(items: T[]): T[] {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

export function useWhatsAppChats(filters: WhatsAppChatFilters) {
  const query = useInfiniteQuery({
    ...live,
    queryKey: whatsAppChatKeys.list(filters),
    queryFn: ({ pageParam }) => service.list(filters, pageParam),
    initialPageParam: firstCursor,
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
    refetchInterval: refreshPages,
  });
  const chats = useMemo(
    () => byId(query.data?.pages.flatMap((page) => page.chats) ?? []),
    [query.data],
  );
  return { ...query, chats };
}

export function useWhatsAppChat(id: string | null) {
  const client = useQueryClient();
  return useQuery<WhatsAppChat, ApiError>({
    ...live,
    queryKey: whatsAppChatKeys.chat(id ?? ""),
    queryFn: () => service.chat(id!),
    enabled: Boolean(id),
    refetchInterval: REFRESH_MS,
    // The list's row stands in until it arrives, so the chat opens at once.
    placeholderData: () =>
      client
        .getQueriesData<InfiniteData<WhatsAppChatListResponse>>({
          queryKey: whatsAppChatKeys.lists(),
        })
        .flatMap(([, data]) => data?.pages.flatMap((page) => page.chats) ?? [])
        .find((chat) => chat.id === id),
  });
}

/** A chat's messages, oldest first; `fetchNextPage` reads older ones. */
export function useWhatsAppChatMessages(id: string) {
  const query = useInfiniteQuery({
    ...live,
    queryKey: whatsAppChatKeys.messages(id),
    queryFn: ({ pageParam }) => service.messages(id, pageParam),
    initialPageParam: firstCursor,
    getNextPageParam: (page) => page.nextCursor,
    refetchInterval: refreshPages,
  });
  const messages = useMemo(
    () =>
      byId(query.data?.pages.flatMap((page) => page.messages) ?? []).reverse(),
    [query.data],
  );
  return { ...query, messages };
}
