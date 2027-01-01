import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  ChatForwardRequest,
  ChatMessage,
  ChatProfile,
  ChatReason,
  ChatRestrictionType,
  ChatRoomDetail,
  ChatRoomSummary,
  ChatSpeechOutput,
  ChatSpeechStatus,
  ChatStartDirectRequest,
  ChatUpdateScheduledRequest,
  ChatUpdateSettingsRequest,
} from "@veolms/contracts";

import {
  applyScheduled,
  chatAccount,
  applyMessages,
  applyStartedDirect,
  type ChatThread,
} from "./chat.cache";
import { chatKeys } from "./chat.keys";
import { chatService, type ChatRoomList } from "./chat.service";

/** Writes a changed message into its chat. */
function useMessageResult() {
  const client = useQueryClient();
  return (message: ChatMessage) =>
    applyMessages(client, message.roomId, [message]);
}

export function useEditMessage() {
  const apply = useMessageResult();
  return useMutation({
    mutationFn: (v: { roomId: string; seq: number; body: string }) =>
      chatService.edit(v.roomId, v.seq, v.body),
    onSuccess: ({ message }) => apply(message),
  });
}

export function useDeleteMessage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      roomId: string;
      seq: number;
      scope: "everyone" | "me";
    }) => chatService.remove(v.roomId, v.seq, v.scope),
    onMutate: (v) => {
      // "Delete for me" disappears at once; "for everyone" waits for the event.
      if (v.scope !== "me") return;
      client.setQueryData<ChatThread>(chatKeys.messages(v.roomId), (thread) =>
        thread
          ? {
              ...thread,
              messages: thread.messages.filter((m) => m.seq !== v.seq),
            }
          : thread,
      );
    },
    onSuccess: (_data, v) => {
      if (v.scope === "everyone") {
        void client.invalidateQueries({ queryKey: chatKeys.room(v.roomId) });
      }
    },
  });
}

export function useRestoreMessage() {
  const apply = useMessageResult();
  return useMutation({
    mutationFn: (v: { roomId: string; seq: number }) =>
      chatService.restore(v.roomId, v.seq),
    onSuccess: ({ message }) => apply(message),
  });
}

export function usePinMessage() {
  const apply = useMessageResult();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: { roomId: string; seq: number; pinned: boolean }) =>
      chatService.pin(v.roomId, v.seq, v.pinned),
    onSuccess: ({ message }) => {
      apply(message);
      void client.invalidateQueries({
        queryKey: chatKeys.room(message.roomId),
      });
    },
  });
}

/** A message shown with your reaction before the answer: the server's version. */
const beforeReaction = new WeakMap<ChatMessage, ChatMessage>();

export function useReactToMessage() {
  const client = useQueryClient();
  const apply = useMessageResult();
  const change = (
    v: { roomId: string; seq: number },
    to: (message: ChatMessage) => ChatMessage,
  ) =>
    client.setQueryData<ChatThread>(
      chatKeys.messages(v.roomId),
      (thread) =>
        thread && {
          ...thread,
          messages: thread.messages.map((m) => (m.seq === v.seq ? to(m) : m)),
        },
    );
  const shown = (v: { roomId: string; seq: number }) =>
    client
      .getQueryData<ChatThread>(chatKeys.messages(v.roomId))
      ?.messages.find((m) => m.seq === v.seq);
  return useMutation({
    mutationFn: async (v: {
      roomId: string;
      seq: number;
      emoji: string | null;
      previous: string | null;
      /** Your reaction before this one on the message: they go in order. */
      after: Promise<void>;
      /** Who reacted: another account may be signed in once it is sent. */
      account: string | null;
    }) => {
      await v.after;
      return chatService.react(v.roomId, v.seq, v.emoji, v.account);
    },
    // Shows at once, like WhatsApp; the answer (and the event) correct it.
    onMutate: (v) => {
      const before = shown(v);
      change(v, (m) => {
        const reactions = { ...m.reactions };
        if (v.previous) {
          reactions[v.previous] = (reactions[v.previous] ?? 1) - 1;
          if (reactions[v.previous]! <= 0) delete reactions[v.previous];
        }
        if (v.emoji) reactions[v.emoji] = (reactions[v.emoji] ?? 0) + 1;
        return { ...m, reactions };
      });
      const optimistic = shown(v);
      if (before && optimistic && optimistic !== before) {
        beforeReaction.set(optimistic, beforeReaction.get(before) ?? before);
      }
      return optimistic;
    },
    // Refused (muted, offline): it did not happen, so it must not stay. A
    // message the server has sent again since is already right.
    onError: (_error, v, optimistic) => {
      const server = optimistic && beforeReaction.get(optimistic);
      if (server) change(v, (m) => (m === optimistic ? server : m));
    },
    onSuccess: ({ message }) => {
      apply(message);
      // "You reacted 👍 to: …" in the chat list.
      void client.invalidateQueries({ queryKey: chatKeys.rooms() });
    },
  });
}

export function useStarMessage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: { roomId: string; seq: number; starred: boolean }) =>
      chatService.star(v.roomId, v.seq, v.starred),
    onSuccess: () =>
      void client.invalidateQueries({ queryKey: chatKeys.stars() }),
  });
}

/**
 * Puts a chat's new header (a settings answer) in the cache at once, in its
 * page and its row in the list, then checks with the server in the
 * background: the change shows without waiting for a second request.
 */
export function storeRoomDetail(client: QueryClient, room: ChatRoomDetail) {
  client.setQueryData(chatKeys.room(room.id), room);
  client.setQueryData<ChatRoomList>(chatKeys.rooms(), (old) =>
    old
      ? {
          ...old,
          rooms: old.rooms.map((r) =>
            r.id === room.id
              ? (Object.fromEntries(
                  Object.keys(r).map((key) => [
                    key,
                    key in room
                      ? room[key as keyof ChatRoomDetail]
                      : r[key as keyof ChatRoomSummary],
                  ]),
                ) as unknown as ChatRoomSummary)
              : r,
          ),
        }
      : old,
  );
  void client.invalidateQueries({ queryKey: chatKeys.rooms() });
}

function useRoomResult() {
  const client = useQueryClient();
  return (roomId: string) => {
    void client.invalidateQueries({ queryKey: chatKeys.room(roomId) });
    void client.invalidateQueries({ queryKey: chatKeys.rooms() });
  };
}

export function useUpdateMyChatState() {
  const refresh = useRoomResult();
  return useMutation({
    mutationFn: (v: {
      roomId: string;
      patch: {
        notifyLevel?: "all" | "mentions" | "none";
        muteFor?: "8h" | "1w" | "always" | "off";
        archived?: boolean;
        pinned?: boolean;
        /** Staff: read receipts in this chat (null: their setting). */
        readReceipts?: boolean | null;
      };
    }) => chatService.updateMyState(v.roomId, v.patch),
    onSuccess: (_d, v) => refresh(v.roomId),
  });
}

export function useUpdateRoomSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      roomId: string;
      patch: Parameters<typeof chatService.updateSettings>[1];
    }) => chatService.updateSettings(v.roomId, v.patch),
    onSuccess: (data) => storeRoomDetail(client, data.room),
  });
}

export function useSetHelper() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: { roomId: string; userId: string; helper: boolean }) =>
      chatService.setHelper(v.roomId, v.userId, v.helper),
    onSuccess: (_d, v) =>
      void client.invalidateQueries({
        queryKey: [...chatKeys.all, "members", v.roomId],
      }),
  });
}

export function useLeaveChat() {
  const refresh = useRoomResult();
  return useMutation({
    mutationFn: (roomId: string) => chatService.leave(roomId),
    onSuccess: (_d, roomId) => refresh(roomId),
  });
}

/**
 * "Clear chat" empties your copy at once; "Delete chat" also takes it out
 * of your list. The server is told in the background, then checked.
 */
/** Forward: the chats it went to show it in the list straight away. */
export function useForwardMessages() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: ChatForwardRequest) => chatService.forward(input),
    onSuccess: (_result, input) => {
      void client.invalidateQueries({ queryKey: chatKeys.rooms() });
      for (const roomId of input.toRoomIds) {
        void client.invalidateQueries({ queryKey: chatKeys.messages(roomId) });
      }
    },
  });
}

export function useClearChat() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: { roomId: string; deleteChat: boolean }) =>
      chatService.clearChat(v.roomId, v.deleteChat),
    onMutate: async ({ roomId, deleteChat }) => {
      await client.cancelQueries({ queryKey: chatKeys.rooms() });
      client.setQueryData<ChatRoomList>(chatKeys.rooms(), (old) =>
        old
          ? {
              ...old,
              rooms: deleteChat
                ? old.rooms.filter((r) => r.id !== roomId)
                : old.rooms.map((r) =>
                    r.id === roomId
                      ? { ...r, lastMessage: null, unreadCount: 0 }
                      : r,
                  ),
            }
          : old,
      );
      client.setQueryData<ChatThread>(chatKeys.messages(roomId), (old) =>
        old
          ? { ...old, messages: [], hasMoreBefore: false, oldestSeq: null }
          : old,
      );
    },
    onSettled: (_d, _e, { roomId }) => {
      void client.invalidateQueries({ queryKey: chatKeys.rooms() });
      void client.invalidateQueries({ queryKey: chatKeys.messages(roomId) });
    },
  });
}

export function useStartDirect() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => chatService.startDirect({ userId }),
    onSuccess: ({ room }) => {
      client.setQueryData(chatKeys.room(room.id), room);
      void client.invalidateQueries({ queryKey: chatKeys.rooms() });
    },
  });
}

export function useCreateTeamRoom() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: chatService.createTeamRoom,
    onSuccess: ({ room }) => {
      client.setQueryData(chatKeys.room(room.id), room);
      void client.invalidateQueries({ queryKey: chatKeys.rooms() });
    },
  });
}

/** Group admins: add people to a team group, or take one out. */
export function useAddTeamMembers() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: { roomId: string; userIds: string[] }) =>
      chatService.addTeamMembers(v.roomId, v.userIds),
    onSuccess: ({ room }) => {
      client.setQueryData(chatKeys.room(room.id), room);
      void client.invalidateQueries({ queryKey: chatKeys.rooms() });
      void client.invalidateQueries({
        queryKey: [...chatKeys.all, "members", room.id],
      });
    },
  });
}

export function useRemoveTeamMember() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: { roomId: string; userId: string }) =>
      chatService.removeTeamMember(v.roomId, v.userId),
    onSuccess: (_d, v) => {
      void client.invalidateQueries({ queryKey: chatKeys.room(v.roomId) });
      void client.invalidateQueries({ queryKey: chatKeys.rooms() });
      void client.invalidateQueries({
        queryKey: [...chatKeys.all, "members", v.roomId],
      });
    },
  });
}

/**
 * The first message of a draft private chat: opens the chat and sends it
 * in one request, then fills the cache so the real chat shows at once.
 */
export function useSendFirstDirectMessage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Required<ChatStartDirectRequest>) =>
      chatService.startDirect(input),
    onSuccess: (result) => {
      applyStartedDirect(client, result);
      void client.invalidateQueries({ queryKey: chatKeys.rooms() });
    },
  });
}

export function useAnswerRequest() {
  const refresh = useRoomResult();
  return useMutation({
    mutationFn: async (v: {
      roomId: string;
      accept: boolean;
    }): Promise<void> => {
      if (v.accept) await chatService.acceptDirect(v.roomId);
      else await chatService.declineDirect(v.roomId);
    },
    onSuccess: (_d, v) => refresh(v.roomId),
  });
}

export function useBlockUser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: { userId: string; blocked: boolean }) =>
      v.blocked ? chatService.block(v.userId) : chatService.unblock(v.userId),
    onSuccess: () => void client.invalidateQueries({ queryKey: chatKeys.all }),
  });
}

export function useRestrictMember() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      userId: string;
      roomId: string | null;
      type: ChatRestrictionType;
      durationMinutes: number | null;
      reason: ChatReason;
    }) => chatService.restrict(input),
    onSuccess: (_d, v) => {
      if (v.roomId)
        void client.invalidateQueries({ queryKey: chatKeys.room(v.roomId) });
    },
  });
}

export function useReportMessage() {
  return useMutation({
    mutationFn: (v: {
      roomId: string;
      seq: number;
      reason: ChatReason;
      details?: string;
      block?: boolean;
    }) =>
      chatService.report(v.roomId, v.seq, {
        reason: v.reason,
        ...(v.details ? { details: v.details } : {}),
        ...(v.block ? { block: true } : {}),
      }),
  });
}

export function useUpdateChatProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<ChatProfile>) =>
      chatService.updateProfile(patch),
    onMutate: (patch) => {
      const before = client.getQueryData<ChatProfile>(chatKeys.profile());
      if (before) {
        client.setQueryData<ChatProfile>(chatKeys.profile(), {
          ...before,
          ...patch,
        });
      }
      return { before };
    },
    onError: (_error, _patch, context) => {
      if (context?.before) {
        client.setQueryData(chatKeys.profile(), context.before);
      }
    },
    onSuccess: (profile) => {
      client.setQueryData(chatKeys.profile(), profile);
      // Ticks and "last seen" depend on it.
      void client.invalidateQueries({ queryKey: chatKeys.rooms() });
      void client.invalidateQueries({
        queryKey: [...chatKeys.all, "room"],
      });
    },
  });
}

export function useHandleReport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; status: "actioned" | "dismissed" }) =>
      chatService.handleReport(v.id, v.status),
    onSuccess: () =>
      void client.invalidateQueries({
        queryKey: [...chatKeys.all, "reports"],
      }),
  });
}

export function useLiftRestriction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => chatService.liftRestriction(id),
    onSuccess: () =>
      void client.invalidateQueries({
        queryKey: [...chatKeys.all, "restrictions"],
      }),
  });
}

/** How many parts of a Speak to text recording are converted at once. */
const SPEECH_PARALLEL = 4;

/** A blip worth one more try: no answer, or the speech service down. */
function isRetryable(error: unknown) {
  const status = (error as { status?: number }).status ?? 0;
  return status === 0 || status === 502 || status === 503 || status >= 504;
}

/**
 * Speak to text: the parts of one recording to text, side by side (a
 * 3-minute recording is 7 parts, back in about the time of one), each
 * tried a second time after a blip. Their texts are joined in order.
 */
export function useConvertSpeech() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      parts,
      output,
      signal,
    }: {
      parts: Blob[];
      output: ChatSpeechOutput;
      signal?: AbortSignal;
    }) => {
      const texts = new Array<string>(parts.length).fill("");
      let next = 0;
      let secondsLeft: number | null = null;
      const worker = async () => {
        while (next < parts.length) {
          const index = next;
          next += 1;
          const convert = () =>
            chatService.speechToText(parts[index]!, output, signal);
          const answer = await convert().catch(async (error: unknown) => {
            if (signal?.aborted || !isRetryable(error)) throw error;
            await new Promise((resolve) => setTimeout(resolve, 600));
            return convert();
          });
          texts[index] = answer.text;
          secondsLeft =
            secondsLeft === null
              ? answer.secondsLeftToday
              : Math.min(secondsLeft, answer.secondsLeftToday);
        }
      };
      try {
        await Promise.all(
          Array.from(
            { length: Math.min(SPEECH_PARALLEL, parts.length) },
            worker,
          ),
        );
      } finally {
        if (secondsLeft !== null) {
          const left: number = secondsLeft;
          client.setQueryData<ChatSpeechStatus>(chatKeys.speech(), (status) =>
            status ? { ...status, secondsLeftToday: left } : status,
          );
        }
      }
      return texts
        .map((text) => text.trim())
        .filter(Boolean)
        .join(" ");
    },
    onError: (error) => {
      // Used up today, or turned off: the button reflects it.
      const status = (error as { status?: number }).status;
      if (status === 429 || status === 403) {
        void client.invalidateQueries({ queryKey: chatKeys.speech() });
      }
    },
  });
}

/**
 * Saves academy chat settings. Speak to text's on/off and minutes change
 * what the button shows, so its status is fetched again.
 */
export function useUpdateChatPlatformSettings() {
  const client = useQueryClient();
  return useMutation({
    // One after another: the last choice is the one that stays.
    scope: { id: "chat-platform-settings" },
    mutationFn: async (patch: ChatUpdateSettingsRequest) =>
      (await chatService.updatePlatformSettings(patch)).settings,
    onSuccess: (settings) => {
      client.setQueryData(chatKeys.platformSettings(), settings);
      void client.invalidateQueries({ queryKey: chatKeys.scheduled() });
      void client.invalidateQueries({ queryKey: chatKeys.speech() });
    },
  });
}

/**
 * Changes to your messages that are sent later. Each answers once the server
 * has it, with the list already changed; a refusal asks for the list again
 * (it may have been sent, or changed on another device).
 */
export function useScheduledActions() {
  const client = useQueryClient();
  const onError = () =>
    client.invalidateQueries({ queryKey: chatKeys.scheduled() });
  const onMutate = chatAccount;
  const apply = (
    account: string | null,
    change: Parameters<typeof applyScheduled>[1],
  ) => {
    if (account === chatAccount()) applyScheduled(client, change);
  };

  const update = useMutation({
    mutationFn: (v: { id: string } & ChatUpdateScheduledRequest) => {
      const { id, ...patch } = v;
      return chatService.updateScheduled(id, patch);
    },
    onMutate,
    onSuccess: ({ scheduled }, _, account) =>
      apply(account, { put: scheduled }),
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => chatService.deleteScheduled(id),
    onMutate,
    onSuccess: (_, id, account) => apply(account, { gone: id }),
    onError,
  });
  const restore = useMutation({
    mutationFn: (id: string) => chatService.restoreScheduled(id),
    onMutate,
    onSuccess: ({ scheduled }, _, account) =>
      apply(account, { put: scheduled }),
    onError,
  });
  const sendNow = useMutation({
    mutationFn: (id: string) => chatService.sendScheduledNow(id),
    onMutate,
    onSuccess: (_, id, account) => apply(account, { gone: id }),
    onError,
  });
  return {
    update: update.mutateAsync,
    remove: remove.mutateAsync,
    restore: restore.mutateAsync,
    sendNow: sendNow.mutateAsync,
  };
}
