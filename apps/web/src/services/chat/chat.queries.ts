import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  ChatRoomDetail,
  ChatRoomSummary,
  ChatTaskStatus,
} from "@veolms/contracts";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useNavigate } from "react-router";

import { upsertMessages, type ChatThread } from "./chat.cache";
import { chatKeys } from "./chat.keys";
import {
  getOutboxSnapshot,
  resumeOutbox,
  subscribeOutbox,
  type OutgoingMessage,
} from "./chat.outbox";
import {
  getTypingSnapshot,
  isChatStreamLive,
  setChatLinkOpener,
  startChatStream,
  subscribeChatStreamLive,
  subscribeTyping,
} from "./chat.realtime";
import { chatService, type ChatRoomList } from "./chat.service";

function useChatRoomsQuery<T>(
  enabled: boolean,
  select?: (rooms: ChatRoomList) => T,
) {
  const live = useSyncExternalStore(
    subscribeChatStreamLive,
    isChatStreamLive,
    () => false,
  );
  return useQuery({
    queryKey: chatKeys.rooms(),
    queryFn: () => chatService.listRooms(),
    enabled,
    staleTime: 30_000,
    // The stream keeps it current; without it, ask again now and then.
    refetchInterval: live ? false : 60_000,
    refetchOnWindowFocus: true,
    select,
  });
}

export function useChatRooms(enabled = true) {
  return useChatRoomsQuery<ChatRoomList>(enabled);
}

/**
 * Pull to refresh on Chats: asks for the chat list again now. Resolves to
 * false when that failed (the list on screen stays as it was).
 */
export function useRefreshChatRooms() {
  const client = useQueryClient();
  return useCallback(async () => {
    await client.refetchQueries({ queryKey: chatKeys.rooms(), type: "active" });
    return client.getQueryState(chatKeys.rooms())?.status !== "error";
  }, [client]);
}

const unreadTotalOf = (rooms: ChatRoomList) => rooms.unreadTotal;

/** How many chats' messages are unread; changes only when the count does. */
export function useUnreadChatCount(enabled = true): number {
  return useChatRoomsQuery(enabled, unreadTotalOf).data ?? 0;
}

/**
 * A chat's header and settings. Until it arrives, the chat list's entry
 * stands in for it, so an open chat draws at once (name, picture, ticks)
 * instead of a skeleton.
 */
export function useChatRoom(roomId: string | null) {
  const client = useQueryClient();
  return useQuery({
    queryKey: chatKeys.room(roomId ?? ""),
    queryFn: async () => (await chatService.getRoom(roomId!)).room,
    enabled: Boolean(roomId),
    staleTime: 30_000,
    // Its ticks and the other person's "last seen" come from the stream;
    // ones it missed (the tab asleep, the stream away) come back when the
    // window is used again, as the chat list's do. The app's default is off:
    // a chat opened from a notification kept single ticks on messages the
    // other person had read and reacted to, and a "last seen" from before.
    refetchOnWindowFocus: true,
    placeholderData: () => {
      const summary = client
        .getQueryData<ChatRoomList>(chatKeys.rooms())
        ?.rooms.find((room) => room.id === roomId);
      return summary ? detailFromSummary(summary) : undefined;
    },
  });
}

/** A chat list entry dressed as a chat's details (for the first frame). */
function detailFromSummary(summary: ChatRoomSummary): ChatRoomDetail {
  return {
    ...summary,
    description: null,
    directMessagesAllowed: false,
    attachmentsAllowed: true,
    memberCount: null,
    pinnedMessages: [],
    memberNames: [],
    peerPresence: null,
  };
}

const PREFETCH_STALE_MS = 30_000;

/**
 * Starts loading a chat before it is opened (the pointer reaches its row,
 * a finger touches it, or the list just loaded and it is near the top), so
 * opening it is instant. Does nothing for a chat already in the cache.
 */
export function prefetchChat(client: QueryClient, roomId: string) {
  if (!client.getQueryData(chatKeys.messages(roomId))) {
    void client.prefetchQuery({
      queryKey: chatKeys.messages(roomId),
      queryFn: () => chatService.listMessages(roomId, { limit: 50 }),
      staleTime: Number.POSITIVE_INFINITY,
    });
  }
  void client.prefetchQuery({
    queryKey: chatKeys.room(roomId),
    queryFn: async () => (await chatService.getRoom(roomId)).room,
    staleTime: PREFETCH_STALE_MS,
  });
}

/** A chat's messages (newest page first), and a way to load older ones. */
export function useChatThread(roomId: string | null) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: chatKeys.messages(roomId ?? ""),
    queryFn: async (): Promise<ChatThread> =>
      chatService.listMessages(roomId!, { limit: 50 }),
    enabled: Boolean(roomId),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
  });
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Scroll events come faster than renders: one older page at a time.
  const inFlight = useRef(false);

  const loadOlder = useCallback(async () => {
    if (!roomId || inFlight.current) return;
    const thread = client.getQueryData<ChatThread>(chatKeys.messages(roomId));
    const oldest = thread?.messages[0]?.seq;
    if (!thread || !thread.hasMoreBefore || oldest === undefined) return;
    inFlight.current = true;
    setLoadingOlder(true);
    try {
      // Bigger pages further back: scrolling up a long group asks rarely.
      const page = await chatService.listMessages(roomId, {
        before: oldest,
        limit: 100,
      });
      client.setQueryData<ChatThread>(chatKeys.messages(roomId), (current) =>
        current
          ? {
              ...upsertMessages(current, page.messages),
              hasMoreBefore: page.hasMoreBefore,
            }
          : current,
      );
    } finally {
      inFlight.current = false;
      setLoadingOlder(false);
    }
  }, [client, roomId]);

  return { ...query, loadOlder, loadingOlder };
}

/** Keeps the tab's chat stream open while mounted. */
export function useChatStream(viewerId: string | null, enabled = true) {
  const client = useQueryClient();
  const navigate = useNavigate();
  useEffect(() => {
    if (!enabled) return;
    return startChatStream(client, viewerId);
  }, [client, viewerId, enabled]);
  // A desktop notification opens its chat without reloading the page.
  useEffect(() => {
    if (!enabled) return;
    setChatLinkOpener((path) => navigate(path));
    return () => setChatLinkOpener(null);
  }, [navigate, enabled]);
}

// One chat's own, and the same list while nothing about it changes: someone
// typing, or a file being sent, in one chat is nothing to the others.
const NOBODY: string[] = [];

export function useTypingNames(roomId: string | null): string[] {
  const names = () =>
    (roomId ? getTypingSnapshot().get(roomId) : undefined) ?? NOBODY;
  return useSyncExternalStore(subscribeTyping, names, names);
}

const NOTHING: OutgoingMessage[] = [];

export function useOutgoingMessages(roomId: string | null) {
  const messages = () =>
    (roomId ? getOutboxSnapshot().get(roomId) : undefined) ?? NOTHING;
  return useSyncExternalStore(subscribeOutbox, messages, messages);
}

/**
 * Sends what this account left on its way on this device (a tab closed
 * mid-send, a laptop that slept), on whatever page the app opens: kept
 * there since Send was pressed (chat.outbox.ts). Mounted with the chat
 * stream, in the shell.
 */
export function useResumeChatOutbox(viewerId: string | null, enabled: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled || !viewerId) return;
    void resumeOutbox(client, viewerId);
  }, [client, enabled, viewerId]);
}

export function useChatMembers(roomId: string | null, search: string) {
  return useInfiniteQuery({
    queryKey: chatKeys.members(roomId ?? "", search),
    queryFn: ({ pageParam }) =>
      chatService.listMembers(roomId!, {
        ...(search ? { search } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: Boolean(roomId),
    staleTime: 60_000,
  });
}

export function useChatCandidates(search: string, enabled: boolean) {
  return useQuery({
    queryKey: chatKeys.candidates(search),
    queryFn: () => chatService.candidates(search),
    enabled,
    staleTime: 60_000,
  });
}

export function useStarredMessages(enabled: boolean) {
  return useQuery({
    queryKey: chatKeys.stars(),
    queryFn: () => chatService.listStars(),
    enabled,
  });
}

/** A chat's tasks in a status, newest first, more on demand. */
export function useChatTasks(
  roomId: string,
  status: ChatTaskStatus,
  mine: boolean,
) {
  return useInfiniteQuery({
    queryKey: chatKeys.tasks(roomId, status, mine),
    queryFn: ({ pageParam }) =>
      chatService.listTasks(roomId, status, mine, pageParam ?? undefined),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Tasks from every task chat (staff): everyone's, "me" or one person's. */
export function useAllChatTasks(status: ChatTaskStatus, person?: string) {
  return useInfiniteQuery({
    queryKey: chatKeys.allTasks(status, person),
    queryFn: ({ pageParam }) =>
      chatService.listAllTasks(status, person, pageParam ?? undefined),
    // The per-person summary stays while a filter reloads.
    placeholderData: keepPreviousData,
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** The team's tasks (task admins) or the ones you gave, wherever they are. */
export function useTaskOverview(
  view: "team" | "given",
  status: ChatTaskStatus,
  person?: string,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: chatKeys.taskOverview(view, status, person),
    queryFn: ({ pageParam }) =>
      chatService.taskOverview(view, status, person, pageParam ?? undefined),
    enabled,
    placeholderData: keepPreviousData,
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** One task with its timeline. */
export function useTaskDetail(taskId: string | null) {
  return useQuery({
    queryKey: chatKeys.task(taskId ?? ""),
    queryFn: () => chatService.getTask(taskId!),
    enabled: taskId !== null,
  });
}

/** Your chat privacy and preferences (defaults until it loads). */
export function useChatProfile(enabled = true) {
  return useQuery({
    queryKey: chatKeys.profile(),
    queryFn: () => chatService.getProfile(),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** People you blocked (Settings > Privacy > Blocked). */
export function useBlockedPeople(enabled = true) {
  return useQuery({
    queryKey: chatKeys.blocks(),
    queryFn: () => chatService.listBlocked(),
    enabled,
  });
}

/** Message info: who read and who received your message. */
export function useMessageInfo(roomId: string, seq: number | null) {
  return useQuery({
    queryKey: chatKeys.messageInfo(roomId, seq ?? 0),
    queryFn: () => chatService.messageInfo(roomId, seq!),
    enabled: seq !== null && seq > 0,
    // Receipts are written every few seconds: look again while it is open.
    refetchInterval: 5_000,
  });
}

/**
 * Who reacted to a message, while its reactions list is open. `version`
 * is the message's emoji counts, so a new reaction loads the list again.
 */
export function useMessageReactions(
  roomId: string,
  seq: number,
  version: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: chatKeys.messageReactions(roomId, seq, version),
    queryFn: () => chatService.messageReactions(roomId, seq),
    enabled,
    placeholderData: (previous) => previous,
  });
}

/** The card a name or picture opens; kept a minute (opened again, instant). */
export function useChatPersonCard(userId: string | null) {
  return useQuery({
    queryKey: chatKeys.person(userId ?? ""),
    queryFn: () => chatService.personCard(userId!),
    enabled: Boolean(userId),
    staleTime: 60_000,
  });
}

/** "Search in this chat": newest matches first, more on demand. */
export function useMessageSearch(roomId: string, q: string) {
  return useInfiniteQuery({
    queryKey: chatKeys.search(roomId, q),
    queryFn: ({ pageParam }) =>
      chatService.searchMessages(roomId, q, pageParam ?? undefined),
    initialPageParam: null as number | null,
    getNextPageParam: (last) =>
      last.hasMore ? (last.messages.at(-1)?.seq ?? null) : null,
    enabled: q.trim().length >= 2,
    staleTime: 30_000,
  });
}

/** Staff: reports about this chat's messages, and who is muted or removed. */
export function useChatReports(roomId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: chatKeys.reports(roomId),
    queryFn: () =>
      chatService.listReports({
        status: "open",
        ...(roomId ? { roomId } : {}),
      }),
    enabled,
    staleTime: 30_000,
  });
}

export function useChatRestrictions(roomId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: chatKeys.restrictions(roomId),
    queryFn: () =>
      chatService.listRestrictions({
        active: true,
        ...(roomId ? { roomId } : {}),
      }),
    enabled,
    staleTime: 30_000,
  });
}

/**
 * Speak to text: shown only to staff when the server has it turned on.
 * Minutes left change as it is used; the answer to each part updates them.
 */
export function useChatSpeechStatus(enabled = true) {
  return useQuery({
    queryKey: chatKeys.speech(),
    queryFn: () => chatService.speechStatus(),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** The academy's chat settings (Settings › Speak to text; chat managers). */
export function useChatPlatformSettings(enabled = true) {
  return useQuery({
    queryKey: chatKeys.platformSettings(),
    queryFn: async () => (await chatService.getPlatformSettings()).settings,
    enabled,
  });
}
