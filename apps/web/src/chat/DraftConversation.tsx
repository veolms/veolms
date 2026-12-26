import type { ChatRoomDetail } from "@veolms/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { getApiError } from "../lib/api-error";
import {
  CHAT_DRAFT_MAX_LENGTH,
  chatDrafts as drafts,
} from "../store/chatDrafts.store";
import {
  loadChat,
  useChatPersonCard,
  useSendFirstDirectMessage,
  type ChatThread,
  type OutgoingMessage,
} from "../services/chat";
import { useOpenVeoAgent, useVeoAgentInfo } from "../services/veo-agent";
import { lastSeenLabel } from "./chatFormat";
import { ChatHeader } from "./ChatControls";
import { Composer } from "./Composer";
import type { BubbleContext } from "./MessageBubble";
import { MessageList } from "./MessageList";
import {
  DIRECT_BLOCKED_REASON,
  type DraftChatPerson,
} from "./useStartDirectChat";
import { LoadError } from "../components/LoadError";

const EMPTY_THREAD: ChatThread = {
  messages: [],
  hasMoreBefore: false,
  hasMoreAfter: false,
  lastSeq: 0,
  lastEventSeq: 0,
  oldestSeq: null,
};

const noop = () => {};

/** What the message box needs of a chat, for one that is not on the server yet. */
function draftRoom(
  userId: string,
  person: { name: string; avatarUrl: string | null; username: string | null },
  peerPresence: ChatRoomDetail["peerPresence"],
): ChatRoomDetail {
  return {
    id: `draft-${userId}`,
    kind: "direct",
    title: person.name,
    courseId: null,
    iconUrl: null,
    customIcon: false,
    peer: { id: userId, ...person, role: "learner" },
    directStatus: null,
    requestedByMe: null,
    postingPolicy: "everyone",
    slowModeSeconds: 0,
    status: "active",
    lastSeq: 0,
    lastEventSeq: 0,
    lastMessage: null,
    lastMessageAt: null,
    unreadCount: 0,
    peerDeliveredSeq: null,
    peerReadSeq: null,
    me: {
      roomRole: "member",
      notifyLevel: "all",
      mutedUntil: null,
      archived: false,
      pinned: false,
      lastReadSeq: 0,
      canPost: true,
      cannotPostReason: null,
      canModerate: false,
      isHelper: false,
      restriction: null,
    },
    description: null,
    directMessagesAllowed: true,
    attachmentsAllowed: false,
    memberCount: null,
    pinnedMessages: [],
    memberNames: [],
    peerPresence,
  };
}

/** The not-yet-created chat as a room, so the info panel can show it too. */
export function useDraftRoom(
  userId: string | null,
  known: DraftChatPerson | null,
) {
  const card = useChatPersonCard(userId);
  const name = (card.data?.person ?? known)?.name ?? "";
  const avatarUrl = (card.data?.person ?? known)?.avatarUrl ?? null;
  const username = card.data?.person.username ?? null;
  const presence = card.data?.peerPresence ?? null;
  return useMemo(
    () =>
      userId
        ? draftRoom(userId, { name, avatarUrl, username }, presence)
        : null,
    [userId, name, avatarUrl, username, presence],
  );
}

/**
 * A private chat opened before it exists, so Message never waits on the
 * network: the person's name and an empty chat at once, and the chat is
 * created with its first message (one request). Text only until then.
 */
export function DraftConversation({
  userId,
  viewerId,
  person: known,
  onBack,
  onOpenInfo,
  onOpened,
  onToast,
}: {
  userId: string;
  viewerId: string | null;
  /** Their name and picture, when the opener had them. */
  person: DraftChatPerson | null;
  onBack: () => void;
  /** The contact info, in the right-hand panel, as in a real chat. */
  onOpenInfo: () => void;
  /** The real chat is there (it existed, or the first message made it). */
  onOpened: (roomId: string, userId: string) => void;
  onToast: (message: string) => void;
}) {
  const card = useChatPersonCard(userId);
  const sendFirst = useSendFirstDirectMessage();
  // One id per first message: a retry of the same text is the same message
  // (a send whose answer was lost is not doubled); changed text is a new one.
  const firstRef = useRef<{ body: string; clientId: string } | null>(null);
  const [pending, setPending] = useState<OutgoingMessage | null>(null);

  // The real chat opens: what is typed in the box goes with it.
  const open = useCallback(
    (roomId: string) => {
      const draftId = `draft-${userId}`;
      const typed = drafts.get(draftId);
      if (typed) {
        const there = drafts.get(roomId);
        const joined = there ? `${there}\n${typed}` : typed;
        // A draft holds a limited length: say so rather than cut silently.
        if (joined.length > CHAT_DRAFT_MAX_LENGTH) {
          onToast("Some of your unsent text was too long to keep.");
        }
        drafts.set(roomId, joined);
        drafts.delete(draftId);
      }
      onOpened(roomId, userId);
    },
    [userId, onOpened, onToast],
  );

  // Veo's chat is made by the server, with its welcome in it: the pane is
  // here at once, "typing", until that chat is ready to be shown.
  const startingVeo = useVeoAgentInfo().data?.agent?.userId === userId;
  const startVeo = useOpenVeoAgent().mutateAsync;
  const client = useQueryClient();
  const veoStartedRef = useRef(false);
  // Left before it failed: nothing to say, and no Back to press for them.
  const stillHereRef = useRef(true);
  useEffect(() => {
    stillHereRef.current = true;
    return () => {
      stillHereRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (!startingVeo || veoStartedRef.current) return;
    veoStartedRef.current = true;
    void (async () => {
      try {
        const { roomId } = await startVeo();
        await loadChat(client, roomId);
        open(roomId);
      } catch (error) {
        if (!stillHereRef.current) return;
        onToast(getApiError(error).message);
        onBack();
      }
    })();
  }, [startingVeo, startVeo, client, open, onToast, onBack]);

  // A chat with them turned out to exist: that one opens instead.
  const existingRoomId = card.data?.directRoomId ?? null;
  useEffect(() => {
    if (existingRoomId && !startingVeo) open(existingRoomId);
  }, [existingRoomId, startingVeo, open]);

  const room = useDraftRoom(userId, known)!;
  const name = room.title;
  const avatarUrl = room.peer?.avatarUrl ?? null;
  const presence = room.peerPresence;
  const subtitle = presence?.online
    ? "online"
    : presence?.lastSeenAt
      ? lastSeenLabel(presence.lastSeenAt)
      : "click here for contact info";
  const blocked = startingVeo ? null : (card.data?.messageBlocked ?? null);
  const failed = !startingVeo && card.isError && !card.data;

  async function send(body: string): Promise<boolean> {
    if (startingVeo) {
      // The text stays in the box and moves to the chat when it opens.
      onToast(`One moment, ${name} is getting ready.`);
      return false;
    }
    if (firstRef.current?.body !== body) {
      firstRef.current = { body, clientId: crypto.randomUUID() };
    }
    const { clientId } = firstRef.current;
    setPending({
      clientId,
      account: viewerId,
      roomId: room.id,
      body,
      replyTo: null,
      mentions: [],
      mentionAll: false,
      files: [],
      status: "sending",
      error: null,
      createdAt: new Date().toISOString(),
    });
    try {
      const result = await sendFirst.mutateAsync({
        userId,
        message: { clientId, body },
      });
      open(result.room.id);
      return true;
    } catch (error) {
      setPending(null);
      onToast(getApiError(error).message);
      // The answer may be what was lost, not the message: if the chat now
      // exists, the card says so and this draft opens it (no second copy).
      void card.refetch();
      return false;
    }
  }

  const ctx: BubbleContext = {
    viewerId,
    isGroup: false,
    isDirect: true,
    peerReadSeq: null,
    peerDeliveredSeq: null,
    canModerate: false,
    isHelper: false,
    starred: new Set(),
    myReactions: new Map(),
  };

  return (
    <section
      aria-label={name || "New chat"}
      className="relative flex h-full min-w-0 flex-1 flex-col bg-(--chat-bg) [container-type:size]"
    >
      <ChatHeader
        title={name}
        subtitle={startingVeo ? "typing…" : subtitle}
        active={startingVeo || !!presence?.online}
        avatar={{ url: avatarUrl }}
        infoLabel="Contact info"
        onBack={onBack}
        onOpenInfo={onOpenInfo}
      />

      <div className="relative flex min-h-0 flex-1 flex-col [background:var(--chat-wall,var(--chat-bg))]">
        <div className="chat-wallpaper" aria-hidden="true" />
        {failed ? (
          <div className="relative flex flex-1 items-center justify-center">
            <LoadError
              compact
              subject="this chat"
              error={card.error}
              retrying={card.isFetching}
              onRetry={() => void card.refetch()}
            />
          </div>
        ) : (
          <MessageList
            roomId={room.id}
            thread={EMPTY_THREAD}
            outgoing={pending ? [pending] : []}
            typing={startingVeo ? [name] : undefined}
            ctx={ctx}
            unreadAfterSeq={0}
            openedAtSeq={0}
            focus={null}
            loadingOlder={false}
            onLoadOlder={noop}
            onAction={noop}
            onOpenMedia={noop}
            onJumpTo={noop}
            onAtBottom={noop}
            onRetry={noop}
            onDiscard={noop}
          />
        )}
      </div>

      {blocked && !existingRoomId ? (
        <div className="border-t border-solid border-(--chat-line) bg-(--chat-panel) px-4 py-4 text-center text-[0.88rem] text-(--muted)">
          {DIRECT_BLOCKED_REASON[blocked] || "You can't send messages here."}
        </div>
      ) : failed ? null : (
        <Composer
          room={room}
          viewerId={viewerId}
          replyTo={null}
          onCancelReply={noop}
          editing={null}
          onDoneEditing={noop}
          onEditLast={noop}
          onError={onToast}
          mediaSlot={null}
          onSendFirst={send}
        />
      )}
    </section>
  );
}
