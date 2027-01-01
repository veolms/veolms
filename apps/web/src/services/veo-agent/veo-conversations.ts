import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  VeoConversationResponse,
  VeoConversationsQuery,
  VeoConversationsResponse,
} from "@veolms/contracts";

import api from "../../lib/api-client";
import type { ApiError } from "../../lib/api-error";
import { useAuthStore } from "../../store/auth.store";
import { veoAgentKeys } from "./veo-agent.keys";

const PATH = "/veo-agent/conversations";
/** Nothing tells this page of a new message: it asks. */
const LIST_MS = 30_000;
const CHAT_MS = 8_000;

/** Learners' chats with Veo, for the support team. */
export const veoConversationsService = {
  list: (filters: VeoConversationsQuery, cursor?: string) => {
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.state) params.set("state", filters.state);
    if (cursor) params.set("cursor", cursor);
    return api.get<VeoConversationsResponse>(`${PATH}?${params}`);
  },
  get: (roomId: string, before?: number) =>
    api.get<VeoConversationResponse>(
      `${PATH}/${roomId}${before ? `?before=${before}` : ""}`,
    ),
  act: (roomId: string, action: "take-over" | "hand-back") =>
    api.post<VeoConversationResponse>(`${PATH}/${roomId}/${action}`, {}),
  reply: (roomId: string, input: { clientId: string; body: string }) =>
    api.post<VeoConversationResponse>(`${PATH}/${roomId}/messages`, input),
};

const useAccountKey = () => useAuthStore((state) => state.user?.id) ?? "";

export function useVeoConversations(filters: VeoConversationsQuery) {
  const account = useAccountKey();
  return useInfiniteQuery<
    VeoConversationsResponse,
    ApiError,
    { pages: VeoConversationsResponse[] },
    readonly unknown[],
    string | undefined
  >({
    queryKey: [...veoAgentKeys.conversations(), filters, account],
    queryFn: ({ pageParam }) =>
      veoConversationsService.list(filters, pageParam),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchOnMount: "always",
    refetchInterval: LIST_MS,
  });
}

/** One chat: its newest messages first, then the older ones page by page. */
export function useVeoConversation(roomId: string) {
  const account = useAccountKey();
  return useInfiniteQuery<
    VeoConversationResponse,
    ApiError,
    { pages: VeoConversationResponse[] },
    readonly unknown[],
    number | undefined
  >({
    queryKey: [...veoAgentKeys.conversation(roomId), account],
    queryFn: ({ pageParam }) => veoConversationsService.get(roomId, pageParam),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.olderBefore ?? undefined,
    refetchOnMount: "always",
    refetchInterval: CHAT_MS,
    retry: false,
  });
}

function useConversationAction<Input>(
  roomId: string,
  run: (input: Input) => Promise<VeoConversationResponse>,
) {
  const client = useQueryClient();
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: veoAgentKeys.conversation(roomId) }),
      client.invalidateQueries({ queryKey: veoAgentKeys.conversations() }),
    ]);
  return useMutation<VeoConversationResponse, ApiError, Input>({
    mutationFn: run,
    // Refused too: a colleague may have been first.
    onSettled: refresh,
  });
}

export const useTakeOverVeoConversation = (roomId: string) =>
  useConversationAction(roomId, (action: "take-over" | "hand-back") =>
    veoConversationsService.act(roomId, action),
  );
export const useReplyInVeoConversation = (roomId: string) =>
  useConversationAction(roomId, (input: { clientId: string; body: string }) =>
    veoConversationsService.reply(roomId, input),
  );
