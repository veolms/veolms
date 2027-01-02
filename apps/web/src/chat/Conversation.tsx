import { ArchiveIcon as Archive } from "@phosphor-icons/react/Archive";
import { BellIcon as Bell } from "@phosphor-icons/react/Bell";
import { BellSlashIcon as BellSlash } from "@phosphor-icons/react/BellSlash";
import { BoxArrowUpIcon as BoxArrowUp } from "@phosphor-icons/react/BoxArrowUp";
import { BroomIcon as Broom } from "@phosphor-icons/react/Broom";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { ProhibitIcon as Prohibit } from "@phosphor-icons/react/Prohibit";
import { PushPinIcon as PushPin } from "@phosphor-icons/react/PushPin";
import { PushPinSlashIcon as PushPinSlash } from "@phosphor-icons/react/PushPinSlash";
import { SignOutIcon as SignOut } from "@phosphor-icons/react/SignOut";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UserIcon as User } from "@phosphor-icons/react/User";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { FilePlusIcon as FilePlus } from "@phosphor-icons/react/FilePlus";
import { FlagIcon as Flag } from "@phosphor-icons/react/Flag";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { ThumbsUpIcon as ThumbsUp } from "@phosphor-icons/react/ThumbsUp";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import type {
  ChatAttachment,
  ChatMessage,
  ChatRoomDetail,
  ChatTaskStatus,
  TaskUpdateRequest,
} from "@veolms/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { LoadError } from "../components/LoadError";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { getApiError } from "../lib/api-error";
import { cn } from "../lib/utils";
import {
  applyMessages,
  chatService,
  discardMessage,
  markRoomRead,
  queueReceipt,
  retryMessage,
  sentFileId,
  setChatOnScreen,
  useAnswerRequest,
  useBlockUser,
  useChatThread,
  useDeleteMessage,
  useLeaveChat,
  useOutgoingMessages,
  usePinMessage,
  useReactToMessage,
  useReportMessage,
  useRestoreMessage,
  useRestrictMember,
  useStarMessage,
  useStarredMessages,
  useStartDirect,
  useIsRecording,
  useTypingNames,
  useClearChat,
  useUpdateMyChatState,
  isRoomMuted,
} from "../services/chat";
import {
  assistantKeys,
  useAssistantCards,
  useAssistantInfo,
} from "../services/assistant";
import type { ChatThread } from "../services/chat/chat.cache";
import { useBackDismiss } from "../navigation/useBackDismiss";
import { AssistantWelcome } from "./assistant/AssistantWelcome";
import { useAgentReads } from "./veo-agent/useAgentReads";
import { VeoAgentWelcome } from "./veo-agent/VeoAgentWelcome";
import { VeoTeamNotice } from "./veo-agent/VeoTeamNotice";
import {
  useVeoAgentCards,
  useVeoAgentInfo,
  veoAgentKeys,
} from "../services/veo-agent";
import { chatKeys } from "../services/chat/chat.keys";
import { copyImage } from "./copyImage";
import { roomAvatarUrl } from "./chatIcon";
import {
  ClearChatDialog,
  DeleteMessageDialog,
  MuteChatDialog,
  ReportDialog,
  RestrictDialog,
} from "./ChatDialogs";
import { ChatHeader, chatIconButton } from "./ChatControls";
import { teamBadge } from "../team/teamBadge";
import { copiedMessagesText, lastSeenLabel } from "./chatFormat";
import { copyTextToClipboard } from "../lib/clipboard";
import { Composer, type ComposerHandle } from "./Composer";
import { CHAT_THEME } from "./chatTheme";
import { EmojiPanel } from "./EmojiPanel";
import { MediaViewer } from "./MediaViewer";
import type { ViewerAction } from "./MediaViewerBar";
import { viewableMediaOf, type ViewableMedia } from "./MessageAttachments";
import type { BubbleContext } from "./MessageBubble";
import { fileMiddle, MessageList, type MessageFocus } from "./MessageList";
import { useFlyingMessage } from "./schedule/flyingMessage.store";
import { PersonCard, type CardPerson } from "./PersonCard";
import { ForwardDialog } from "./ForwardDialog";
import { SelectionBar } from "./SelectionBar";
import { VoiceMiniBar } from "./VoiceMiniBar";
import { clearActiveVoice } from "./voicePlayback";
import { ForwardDialog as ForwardTaskDialog } from "../tasks/ForwardDialog";
import { MessageTaskDialog } from "../tasks/MessageTaskDialog";
import { TaskEditDialog } from "../tasks/TaskEditDialog";
import type { ToastMessage } from "../ToastNotification";
import { useUpdateAnyTask } from "../services/tasks";
import { MessageMenu, type MessageAction } from "./MessageMenu";
import type { DraftChatPerson } from "./useStartDirectChat";
import { NeedsInternet } from "../components/NeedsInternet";
import { useOnlineStatus } from "../lib/useOnlineStatus";
import { ChatThreadSkeleton } from "./ChatSkeletons";
import {
  setPendingPrivateReply,
  takePendingPrivateReply,
} from "./privateReply";
import { ModalOverlay } from "../components/layers/ModalOverlay";
import { askFirst } from "../shell/askFirst";
import { blockQuestion, leaveGroupQuestion } from "./chatQuestions";
import { popLikeIcon, type TapPoint } from "../learning/useCommentTapGestures";

/** Your own reactions, remembered for this tab (the server keeps counts). */
const myReactions = new Map<string, string>();
/**
 * Messages whose list is being asked what you reacted with. The answer is
 * false when you reacted meanwhile: that choice stands.
 */
const askingMyReaction = new Map<string, Promise<boolean>>();
/** Your reactions on their way: what the server holds, and the last one sent. */
const reacting = new Map<
  string,
  { saved: string | null; last: Promise<void> }
>();
/** What a double tap on a message gives. */
const LIKE = "👍";

/** Saves one sent file (its name kept). */
/** The pinned bar's one line: the text, else what the file is. */
export function pinnedPreview(message: ChatMessage): string {
  const text = message.body.replace(/\s+/g, " ").trim();
  if (text) return text;
  const first = message.attachments[0];
  if (!first) return message.removedFiles?.length ? "File deleted" : "Message";
  if (first.kind === "audio") return "Voice message";
  if (first.kind === "image") return "Photo";
  if (first.kind === "video") return "Video";
  return first.name || "Document";
}

function downloadAttachment(attachment: ChatAttachment) {
  const link = document.createElement("a");
  link.href = chatService.fileUrl(attachment, true);
  link.download = attachment.name;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
}

type DialogState =
  | { kind: "delete"; messages: ChatMessage[] }
  | { kind: "report"; message: ChatMessage }
  | { kind: "restrict"; message: ChatMessage; mode: "mute" | "ban" }
  | { kind: "react"; message: ChatMessage }
  | { kind: "task"; message: ChatMessage }
  | { kind: "task-forward"; message: ChatMessage }
  | { kind: "task-edit"; taskId: string }
  | { kind: "clear-chat"; mode: "clear" | "delete" }
  | { kind: "mute" }
  | null;

export function Conversation({
  room,
  viewerId,
  onBack,
  onOpenInfo,
  onOpenMessageInfo,
  onOpenSearch,
  onOpenScheduled,
  onOpenTasks,
  jumpRequest,
  mediaRequest,
  onOpenChat,
  onMessagePerson,
  onToast,
  focusComposerToken,
  pendingDropFiles,
  onConsumePendingDropFiles,
}: {
  room: ChatRoomDetail;
  viewerId: string | null;
  onBack: () => void;
  onOpenInfo: () => void;
  onOpenMessageInfo: (message: ChatMessage) => void;
  onOpenSearch: () => void;
  /** `/scheduled`: the messages that wait. */
  onOpenScheduled: () => void;
  onOpenTasks: () => void;
  jumpRequest: { seq: number; token: number } | null;
  /** A photo or video tapped in the chat's info: open the viewer at it. */
  mediaRequest?: { url: string; token: number } | null;
  onOpenChat: (roomId: string) => void;
  /** Message: your chat with them, or a draft chat, at once. */
  onMessagePerson: (person: DraftChatPerson) => void;
  onToast: (message: ToastMessage) => void;
  focusComposerToken: number;
  pendingDropFiles?: { files: File[]; token: number } | null;
  onConsumePendingDropFiles?: () => void;
}) {
  const client = useQueryClient();
  const thread = useChatThread(room.id);
  const offline = !useOnlineStatus();
  // The chat assistant's own chat: its cards, header and welcome.
  const assistant = useAssistantInfo(room.kind === "direct");
  const isAssistantRoom =
    Boolean(assistant.data?.roomId) && assistant.data?.roomId === room.id;
  // The Veo Agent's own chat: its cards and welcome.
  const agent = useVeoAgentInfo(room.kind === "direct");
  const isAgentRoom =
    Boolean(agent.data?.roomId) && agent.data?.roomId === room.id;
  const agentCards = useVeoAgentCards(isAgentRoom ? room.id : null);
  const agentReads = useAgentReads(
    // Quiet while a team member answers: nothing is being read.
    isAgentRoom && !agent.data?.takenOver
      ? thread.data?.messages.at(-1)
      : undefined,
    viewerId,
  );
  // Its messages are written and edited as a card changes: load the cards
  // again when any of them does.
  const agentSignature = useMemo(() => {
    if (!isAgentRoom) return "";
    return (thread.data?.messages ?? [])
      .filter((message) => message.sender?.id !== viewerId)
      .map((message) => `${message.seq}:${message.editedAt ?? ""}`)
      .join(",");
  }, [isAgentRoom, thread.data, viewerId]);
  useEffect(() => {
    if (!agentSignature) return;
    void client.invalidateQueries({ queryKey: veoAgentKeys.cards(room.id) });
    // Someone from the team may have joined, or left.
    void client.invalidateQueries({ queryKey: veoAgentKeys.info() });
  }, [agentSignature, room.id, client]);
  // Cards for every reply loaded, back to the oldest message here.
  const oldestLoadedSeq = useMemo(() => {
    let oldest: number | undefined;
    for (const message of thread.data?.messages ?? []) {
      if (oldest === undefined || message.seq < oldest) oldest = message.seq;
    }
    return oldest;
  }, [thread.data]);
  const assistantCards = useAssistantCards(
    isAssistantRoom ? room.id : null,
    oldestLoadedSeq,
  );
  // A new message from the assistant may be a new reply: load the cards
  // again. Changes to a reply arrive live (assistant.card), not this way.
  const assistantUserId = assistant.data?.assistant?.userId ?? null;
  const assistantNewest = useMemo(() => {
    if (!isAssistantRoom || !assistantUserId) return 0;
    let newest = 0;
    for (const message of thread.data?.messages ?? []) {
      if (message.sender?.id === assistantUserId) {
        newest = Math.max(newest, message.seq);
      }
    }
    return newest;
  }, [isAssistantRoom, assistantUserId, thread.data]);
  useEffect(() => {
    if (assistantNewest === 0) return;
    void client.invalidateQueries({ queryKey: assistantKeys.cards(room.id) });
  }, [assistantNewest, room.id, client]);
  // A reply's pictures show inside it; their file messages are not drawn.
  const assistantInlineSeqs = useMemo(() => {
    const replies = new Map<number, number | null>();
    for (const card of assistantCards.data?.cards ?? []) {
      for (const block of card.blocks) {
        if (block.type === "image")
          replies.set(block.messageSeq, card.messageSeq);
      }
    }
    return replies;
  }, [assistantCards.data]);
  const messagesBySeq = useMemo(() => {
    const map = new Map<number, ChatMessage>();
    for (const message of thread.data?.messages ?? [])
      map.set(message.seq, message);
    return map;
  }, [thread.data]);
  const findMessage = useCallback(
    (seq: number) => messagesBySeq.get(seq),
    [messagesBySeq],
  );
  const onTheirWay = useOutgoingMessages(room.id);
  const flying = useFlyingMessage(room.id);
  const outgoing = useMemo(
    () => (flying ? [...onTheirWay, flying] : onTheirWay),
    [onTheirWay, flying],
  );
  const typing = useTypingNames(room.id);
  const recording = useIsRecording(room.id);
  const stars = useStarredMessages(true);
  const composerRef = useRef<ComposerHandle>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  /** The group a "Reply privately" quote comes from (its name). */
  const [privateReplyGroup, setPrivateReplyGroup] = useState<string | null>(
    null,
  );
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  // The open file, by its address: the chat's files can grow in front of
  // it (earlier messages loaded) without moving the viewer off it.
  // `items` is for a file not among the chat's (one still sending).
  const [viewer, setViewer] = useState<{
    url: string;
    id?: string;
    items: ViewableMedia[];
    /** Another file than the one it was opened at was looked at. */
    moved?: boolean;
  } | null>(null);
  // Every photo, video and document of the loaded messages, oldest first:
  // what the viewer moves through and shows along its foot.
  const chatMedia = useMemo(
    () =>
      (thread.data?.messages ?? []).flatMap((message) =>
        message.deleted
          ? []
          : viewableMediaOf(message.attachments, {
              senderName:
                message.sender?.id === viewerId
                  ? "You"
                  : (message.sender?.name ?? undefined),
              senderAvatarUrl: message.sender?.avatarUrl ?? null,
              senderAvatarName: message.sender?.name ?? undefined,
              sentAt: message.createdAt,
              message,
            }),
      ),
    [thread.data?.messages, viewerId],
  );
  // A photo is also followed by its upload: one opened while being sent
  // moves on to the sent message, though its address and id change.
  const openId = viewer?.id && sentFileId(viewer.id);
  const inChat = viewer
    ? chatMedia.findIndex(
        (media) =>
          media.url === viewer.url ||
          (media.kind === "image" && media.attachment.id === openId),
      )
    : -1;
  const viewerItems = viewer ? (inChat >= 0 ? chatMedia : viewer.items) : [];
  // Not among them: by its own id first, since photos that can no longer be
  // read all have the same address.
  const byId = viewerItems.findIndex(
    (media) => media.attachment.id === viewer?.id,
  );
  const viewerIndex =
    inChat >= 0
      ? inChat
      : byId >= 0
        ? byId
        : Math.max(
            0,
            viewerItems.findIndex((media) => media.url === viewer?.url),
          );
  // The viewer's strip reached the first loaded file: older messages are
  // loaded until one brings a file (or the chat's start is reached).
  const loadingEarlierMedia = useRef(false);
  const loadEarlierMedia = useCallback(async () => {
    if (loadingEarlierMedia.current) return;
    loadingEarlierMedia.current = true;
    const key = chatKeys.messages(room.id);
    const files = () =>
      (client.getQueryData<ChatThread>(key)?.messages ?? []).reduce(
        (count, message) =>
          count +
          (message.deleted
            ? 0
            : message.attachments.filter((a) => a.kind !== "audio").length),
        0,
      );
    const before = files();
    try {
      for (let page = 0; page < 20; page += 1) {
        if (!client.getQueryData<ChatThread>(key)?.hasMoreBefore) break;
        await thread.loadOlder();
        if (files() > before) break;
      }
    } finally {
      loadingEarlierMedia.current = false;
    }
  }, [client, room.id, thread]);
  const [focus, setFocus] = useState<MessageFocus | null>(null);
  /** Messages ticked for Forward (WhatsApp's Select); null when not choosing. */
  const [selected, setSelected] = useState<ReadonlySet<number> | null>(null);
  // Back (the phone's button, the browser's, or a swipe) first unticks the
  // messages, as on WhatsApp, and only the next Back leaves the chat. The
  // layer is added after the chat's own (ChatPage), so it is on top.
  useBackDismiss({
    open: selected !== null,
    onDismiss: () => setSelected(null),
  });
  useBackDismiss({
    open: dialog?.kind === "react",
    onDismiss: () => setDialog(null),
  });
  const [forwarding, setForwarding] = useState<{
    seqs: number[];
    /** One file of a group, picked in the media viewer. */
    attachmentIds?: string[];
  } | null>(null);
  const [person, setPerson] = useState<{
    person: CardPerson;
    anchor: HTMLElement | null;
  } | null>(null);
  const [pinnedIndex, setPinnedIndex] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [mediaSlot, setMediaSlot] = useState<HTMLDivElement | null>(null);
  const [menuBoundary, setMenuBoundary] = useState<HTMLDivElement | null>(null);
  // A drag that ends elsewhere (dropped outside, Esc, left the window)
  // takes the drop area away.
  useEffect(() => {
    if (!dragging) return;
    const end = () => setDragging(false);
    const leftWindow = (event: DragEvent) => {
      if (!event.relatedTarget) setDragging(false);
    };
    // Escape cancels the drag only: claimed first, so the chat's own Escape
    // (which closes the chat) sees it as handled.
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setDragging(false);
    };
    window.addEventListener("keydown", cancel, true);
    window.addEventListener("dragend", end);
    window.addEventListener("drop", end);
    document.addEventListener("dragleave", leftWindow);
    return () => {
      window.removeEventListener("keydown", cancel, true);
      window.removeEventListener("dragend", end);
      window.removeEventListener("drop", end);
      document.removeEventListener("dragleave", leftWindow);
    };
  }, [dragging]);
  const [, forceRender] = useState(0);
  const likeIconRef = useRef<SVGSVGElement>(null);
  // Where the unread part starts, and how far the chat reached when it was
  // opened (the server's count: a copy kept on the device may be behind).
  const unreadAfterRef = useRef<{
    roomId: string;
    seq: number;
    openedAtSeq: number;
  }>({
    roomId: room.id,
    seq: room.me.lastReadSeq,
    openedAtSeq: room.lastSeq,
  });
  if (unreadAfterRef.current.roomId !== room.id) {
    unreadAfterRef.current = {
      roomId: room.id,
      seq: room.me.lastReadSeq,
      openedAtSeq: room.lastSeq,
    };
  }

  const deleteMessage = useDeleteMessage();
  const restoreMessage = useRestoreMessage();
  const pinMessage = usePinMessage();
  const react = useReactToMessage();
  const star = useStarMessage();
  const navigate = useNavigate();
  const updateTask = useUpdateAnyTask();
  const report = useReportMessage();
  const restrict = useRestrictMember();
  const startDirect = useStartDirect();
  const answer = useAnswerRequest();
  const block = useBlockUser();
  const myState = useUpdateMyChatState();
  const leave = useLeaveChat();
  const clearChat = useClearChat();

  useEffect(() => {
    setChatOnScreen(room.id, true);
    // "Reply privately" from a group opens this chat replying to its message.
    const privateReply = takePendingPrivateReply(room.id);
    setPrivateReplyGroup(privateReply?.groupName ?? null);
    setReplyTo(privateReply?.message ?? null);
    setEditing(null);
    setPinnedIndex(0);
    setPerson(null);
    setSelected(null);
    setForwarding(null);
    // Another chat opened (Forward to one chat, Reply privately): the
    // viewer showed this one's files.
    setViewer(null);
    return () => {
      setChatOnScreen(room.id, false);
      // A voice message must not go on playing, out of reach, once its
      // chat is left.
      clearActiveVoice();
    };
  }, [room.id]);

  useEffect(() => {
    if (focusComposerToken > 0) composerRef.current?.focus();
  }, [focusComposerToken]);

  const handledDropTokenRef = useRef(0);
  useEffect(() => {
    if (
      !pendingDropFiles ||
      pendingDropFiles.token === handledDropTokenRef.current
    )
      return;
    handledDropTokenRef.current = pendingDropFiles.token;
    if (room.me.canPost && pendingDropFiles.files.length > 0) {
      composerRef.current?.addFiles(pendingDropFiles.files);
    }
    onConsumePendingDropFiles?.();
  }, [onConsumePendingDropFiles, pendingDropFiles, room.me.canPost]);

  // A search result, a report or a link (notification) asked to show this
  // message: once the chat's messages are in.
  const jumpToken = jumpRequest?.token ?? 0;
  const handledJumpRef = useRef(0);
  const threadReady = Boolean(thread.data);
  useEffect(() => {
    if (!jumpRequest || !threadReady) return;
    if (handledJumpRef.current === jumpRequest.token) return;
    handledJumpRef.current = jumpRequest.token;
    void jumpTo(jumpRequest.seq);
  }, [jumpToken, threadReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // Only a request made while this chat is open (not one left from before).
  const handledMediaRef = useRef(mediaRequest?.token ?? 0);
  useEffect(() => {
    if (!mediaRequest || handledMediaRef.current === mediaRequest.token) return;
    handledMediaRef.current = mediaRequest.token;
    const { url } = mediaRequest;
    const id = chatMedia.find((media) => media.url === url)?.attachment.id;
    setViewer({ url, id, items: chatMedia });
  }, [mediaRequest, chatMedia]);

  const onAtBottom = useCallback(
    (lastSeq: number) => {
      if (document.visibilityState !== "visible" || lastSeq <= 0) return;
      queueReceipt(room.id, { readSeq: lastSeq });
      markRoomRead(client, room.id, lastSeq);
    },
    [client, room.id],
  );

  const starredIds = useMemo(
    () => new Set((stars.data?.messages ?? []).map((m) => m.id)),
    [stars.data],
  );

  /** A person this chat has seen (for their picture on their card). */
  function knownPerson(id: string): CardPerson | null {
    if (room.peer?.id === id) return room.peer;
    for (const message of thread.data?.messages ?? []) {
      if (message.sender?.id === id) return message.sender;
    }
    for (const [, page] of client.getQueriesData<{
      pages: Array<{ members: CardPerson[] }>;
    }>({ queryKey: ["chat", "members", room.id] })) {
      for (const p of page?.pages ?? []) {
        const member = p.members.find((m) => m.id === id);
        if (member) return member;
      }
    }
    return null;
  }

  const copyCode = useCallback(
    (code: string) => {
      void copyTextToClipboard(code).then((copied) =>
        onToast(copied ? "Code copied" : "Couldn't copy the code"),
      );
    },
    [onToast],
  );
  const ctx: BubbleContext = {
    viewerId,
    isGroup: room.kind !== "direct",
    isDirect: room.kind === "direct",
    peerReadSeq: room.peerReadSeq,
    peerDeliveredSeq: room.peerDeliveredSeq,
    canModerate: room.me.canModerate,
    isHelper: room.me.isHelper,
    starred: starredIds,
    tasksEnabled: room.tasksEnabled === true,
    myReactions,
    // Between people only: not with the assistants, nor in the notices.
    ...(isAgentRoom || isAssistantRoom || room.notices
      ? {}
      : {
          onDoubleTap: (message, point) => void toggleLike(message, point),
        }),
    onOpenPerson: (who, anchor) => setPerson({ person: who, anchor }),
    selected,
    menuBoundary,
    onToggleSelect: (seq) =>
      setSelected((current) => {
        const next = new Set(current ?? []);
        if (next.has(seq)) next.delete(seq);
        else next.add(seq);
        return next.size > 0 ? next : null;
      }),
    knownPerson,
    ...(isAgentRoom
      ? {
          agentCards: agentCards.bySeq,
          agentPaused: Boolean(agent.data?.takenOver),
          onAgentError: onToast,
        }
      : {}),
    ...(isAssistantRoom
      ? {
          assistantCards: assistantCards.bySeq,
          onAssistantError: onToast,
          assistantInlineSeqs,
          findMessage,
        }
      : {}),
    ...(room.notices ? { onCopyCode: copyCode } : {}),
  };

  const fail = (error: unknown) => onToast(getApiError(error).message);
  /** Changes a message's task; with `offer`, says so with an Undo. */
  const changeTask = (
    taskId: string,
    body: TaskUpdateRequest,
    offer?: { message: string; undo: TaskUpdateRequest },
  ) =>
    updateTask.mutate(
      { taskId, body },
      {
        onError: fail,
        onSuccess: () => {
          if (!offer) return;
          onToast({
            message: offer.message,
            action: {
              label: "Undo",
              // A promise, so a failure is told even after leaving the chat.
              onClick: () =>
                void updateTask
                  .mutateAsync({ taskId, body: offer.undo })
                  .catch(fail),
            },
          });
        },
      },
    );

  /** On a phone the chat is left at the file last seen: reply is done there. */
  function closeViewer(last?: ViewableMedia) {
    setViewer(null);
    const sent = last?.message?.seq ?? 0;
    const reply = assistantInlineSeqs.get(sent);
    const seq = reply ?? sent;
    if (seq <= 0) return;
    const row = document.getElementById(`chat-message-${seq}`);
    if (row && menuBoundary) {
      const list = menuBoundary.getBoundingClientRect();
      const { top, bottom } = row.getBoundingClientRect();
      const middle = top + fileMiddle(row, menuBoundary);
      if (
        // A reply's pictures can be anywhere in it, not only at its top.
        viewer?.moved && !reply
          ? middle > list.top && middle < list.bottom
          : bottom > list.top && top < list.bottom
      )
        return;
    }
    void jumpTo(seq, undefined, true);
  }

  async function jumpTo(seq: number, from?: number, quiet = false) {
    const present = thread.data?.messages.some((m) => m.seq === seq);
    if (!present) {
      try {
        const page = await chatService.listMessages(room.id, {
          around: seq,
          limit: 40,
        });
        applyMessages(client, room.id, page.messages);
      } catch (error) {
        fail(error);
        return;
      }
    }
    // The list brings it to the middle and blinks it (MessageList).
    setFocus((current) => ({
      seq,
      token: (current?.token ?? 0) + 1,
      ...(from !== undefined ? { from } : {}),
      ...(quiet ? { quiet } : {}),
    }));
  }

  function askMyReaction(message: ChatMessage) {
    const asked = askingMyReaction.get(message.id);
    if (asked) return asked;
    const asking: Promise<boolean> = chatService
      .messageReactions(room.id, message.seq)
      .then(({ reactions }) => {
        if (askingMyReaction.get(message.id) !== asking) return false;
        const mine = reactions.find((person) => person.id === viewerId);
        if (mine) myReactions.set(message.id, mine.emoji);
        return true;
      })
      .finally(() => {
        if (askingMyReaction.get(message.id) === asking)
          askingMyReaction.delete(message.id);
      });
    askingMyReaction.set(message.id, asking);
    return asking;
  }

  /**
   * A double tap: likes the message, or takes your like back. Another emoji
   * of yours on it stays as it is.
   */
  async function toggleLike(message: ChatMessage, point: TapPoint) {
    // After a reload this tab does not know what you reacted with before, and
    // a like would take the place of it: the message's list says.
    if (
      viewerId &&
      !myReactions.has(message.id) &&
      !reacting.has(message.id) &&
      Object.values(message.reactions).some((count) => count > 0)
    ) {
      try {
        // A second double tap meanwhile waits for the same answer, and then
        // takes the first one back.
        if (!(await askMyReaction(message))) return;
      } catch (error) {
        fail(error);
        return;
      }
    }
    const mine = myReactions.get(message.id);
    if (mine && mine !== LIKE) return;
    onAction(`react:${LIKE}`, message);
    if (!mine && likeIconRef.current) popLikeIcon(likeIconRef.current, point);
  }

  /** Your reaction on a message; `emoji` null takes it back. */
  function setReaction(message: ChatMessage, emoji: string | null) {
    const previous = myReactions.get(message.id) ?? null;
    const remember = (mine: string | null) => {
      if (mine) myReactions.set(message.id, mine);
      else myReactions.delete(message.id);
      forceRender((n) => n + 1);
    };
    askingMyReaction.delete(message.id);
    remember(emoji);
    const sent = reacting.get(message.id) ?? {
      saved: previous,
      last: Promise.resolve(),
    };
    reacting.set(message.id, sent);
    // Not `mutate`'s own callbacks: the next reaction would switch them off.
    const request: Promise<void> = react
      .mutateAsync({
        roomId: room.id,
        seq: message.seq,
        emoji,
        previous,
        after: sent.last,
        account: viewerId,
      })
      .then(
        () => {
          sent.saved = emoji;
        },
        (error: unknown) => {
          if (sent.last === request) remember(sent.saved);
          fail(error);
        },
      )
      .finally(() => {
        if (sent.last === request) reacting.delete(message.id);
      });
    sent.last = request;
  }

  function onAction(action: MessageAction, message: ChatMessage) {
    const base = { roomId: room.id, seq: message.seq };
    if (action === "react-remove") {
      setReaction(message, null);
      return;
    }
    if (action.startsWith("react:") || action === "react-toggle") {
      const previous = myReactions.get(message.id) ?? null;
      const picked = action === "react-toggle" ? previous : action.slice(6);
      if (action === "react-toggle" && !previous) {
        setDialog({ kind: "react", message });
        return;
      }
      setReaction(message, picked === previous ? null : picked);
      return;
    }
    switch (action) {
      case "forward":
        setForwarding({ seqs: [message.seq] });
        return;
      case "select":
        setSelected(new Set([message.seq]));
        return;
      case "reply":
        setEditing(null);
        setReplyTo(message);
        // The box takes the keys (and a phone's keyboard opens), as on
        // WhatsApp, also when the same message is swiped again.
        composerRef.current?.focus();
        return;
      case "info":
        onOpenMessageInfo(message);
        return;
      case "copy":
        void copyTextToClipboard(message.body).then((copied) =>
          onToast(copied ? "Message copied" : "Couldn't copy the message"),
        );
        return;
      case "download":
        // Each file in turn (browsers allow several from one click).
        message.attachments.forEach((attachment, i) => {
          setTimeout(() => downloadAttachment(attachment), i * 400);
        });
        return;
      case "copy-image": {
        const photo = message.attachments.find((a) => a.kind === "image");
        if (!photo) return;
        copyImage(photo, message.body)
          .then(() => onToast("Image copied"))
          .catch(() =>
            onToast("Couldn't copy this image. Use Download instead."),
          );
        return;
      }
      case "copy-link":
        // Opens this chat at this message, blinking (for the people in it).
        void navigator.clipboard
          ?.writeText(
            `${window.location.origin}/chat/${room.id}?seq=${message.seq}`,
          )
          .then(() => onToast("Link copied"));
        return;
      case "edit":
        setReplyTo(null);
        setEditing(message);
        return;
      case "pin":
      case "unpin":
        pinMessage.mutate(
          { ...base, pinned: action === "pin" },
          { onError: fail },
        );
        return;
      case "star":
      case "unstar":
        star.mutate({ ...base, starred: action === "star" }, { onError: fail });
        return;
      case "task":
        setDialog({ kind: "task", message });
        return;
      case "task-open":
        if (message.task?.id) void navigate(`/tasks/${message.task.id}`);
        return;
      case "task-forward":
        setDialog({ kind: "task-forward", message });
        return;
      case "task-edit":
        if (message.task?.id)
          setDialog({ kind: "task-edit", taskId: message.task.id });
        return;
      case "task-unassign": {
        const assignee = message.task?.assignee;
        if (!message.task?.id || !assignee) return;
        changeTask(
          message.task.id,
          { assigneeId: null },
          {
            message: `${assignee.name} no longer has this task`,
            undo: { assigneeId: assignee.id },
          },
        );
        return;
      }
      case "task-todo":
      case "task-doing":
      case "task-review":
      case "task-done": {
        if (!message.task?.id) return;
        const status = action.slice(5) as ChatTaskStatus;
        const was = message.task.status;
        changeTask(
          message.task.id,
          { status },
          // Done takes it off the list of open tasks: a slip can be undone.
          status === "done" && was !== "done"
            ? { message: "Task marked as done", undo: { status: was } }
            : undefined,
        );
        return;
      }
      case "restore":
        restoreMessage.mutate(base, { onError: fail });
        return;
      case "react-more":
        setDialog({ kind: "react", message });
        return;
      case "delete":
        // Not sent yet (still on its way, or failed): the server has no
        // such message; it is taken off this device's queue instead.
        if (message.seq === 0) {
          discardMessage(room.id, message.id);
          return;
        }
        setDialog({ kind: "delete", messages: [message] });
        return;
      case "report":
        setDialog({ kind: "report", message });
        return;
      case "mute-sender":
        setDialog({ kind: "restrict", message, mode: "mute" });
        return;
      case "reply-privately":
        // Opens the private chat with this message as the reply's quote.
        if (message.sender) {
          startDirect.mutate(message.sender.id, {
            onSuccess: ({ room: direct }) => {
              setPendingPrivateReply(direct.id, {
                message,
                groupName: room.title ?? null,
              });
              onOpenChat(direct.id);
            },
            onError: fail,
          });
        }
        return;
      case "message-sender":
        if (message.sender) {
          const { id, name, avatarUrl } = message.sender;
          onMessagePerson({ id, name, avatarUrl });
        }
        return;
    }
  }

  /**
   * An action from the media viewer's bar, on the open file's message. What
   * belongs in the chat (reply, info, edit, show in chat) closes the viewer
   * first; the rest happen over it (star, pin, react, forward, delete…).
   */
  function onViewerAction(action: ViewerAction, item: ViewableMedia) {
    const message = item.message;
    if (action === "download") {
      downloadAttachment(item.attachment);
      return;
    }
    if (!message) return;
    switch (action) {
      case "show-in-chat":
        setViewer(null);
        void jumpTo(message.seq);
        return;
      case "reply":
      case "info":
      case "edit":
      case "reply-privately":
      case "message-sender":
        setViewer(null);
        onAction(action, message);
        return;
      case "copy-image":
        // This photo, not the message's first.
        if (item.kind !== "image") return;
        copyImage(item.attachment, message.body)
          .then(() => onToast("Image copied"))
          .catch(() =>
            onToast("Couldn't copy this image. Use Download instead."),
          );
        return;
      case "forward":
        // This file only, not the whole group it was sent in.
        setForwarding({
          seqs: [message.seq],
          ...(message.attachments.length > 1
            ? { attachmentIds: [item.attachment.id] }
            : {}),
        });
        return;
      default:
        onAction(action, message);
    }
  }

  function editLast() {
    const last = [...(thread.data?.messages ?? [])]
      .reverse()
      .find((m) => m.sender?.id === viewerId && !m.deleted && m.body);
    if (last) onAction("edit", last);
  }

  const pinned = room.pinnedMessages;
  const shownPin = pinned[pinnedIndex % Math.max(1, pinned.length)];
  const isRequestForMe =
    room.kind === "direct" &&
    room.directStatus === "requested" &&
    room.requestedByMe === false;
  // WhatsApp's header line: typing, then online / last seen (private
  // chats) or the members' names (groups).
  const presence = room.peerPresence;
  const assistantSubtitle = isAssistantRoom
    ? (assistant.data?.problem ??
      (assistant.data?.online
        ? "online"
        : "offline · messages wait until it is back"))
    : null;
  const doing = recording ? "recording audio…" : "typing…";
  const subtitle = isAgentRoom
    ? typing.length > 0
      ? doing
      : agentReads
        ? `${agent.data?.agent?.name ?? "Veo"} is reading…`
        : "Bot"
    : assistantSubtitle
      ? typing.length > 0
        ? doing
        : assistantSubtitle
      : typing.length > 0
        ? room.kind === "direct"
          ? doing
          : `${typing.slice(0, 2).join(", ")} ${typing.length === 1 ? "is" : "are"} ${doing}`
        : room.kind === "direct"
          ? presence?.online
            ? "online"
            : presence?.lastSeenAt
              ? lastSeenLabel(presence.lastSeenAt)
              : room.peer
                ? (teamBadge(room.peer.role, room.peer.title) ??
                  "click here for contact info")
                : ""
          : room.memberNames.length > 0
            ? ["You", ...room.memberNames].join(", ") +
              ((room.memberCount ?? 0) > room.memberNames.length + 1 ? "…" : "")
            : "click here for group info";
  const headerButton = cn(chatIconButton, "size-11 text-(--text)");

  return (
    <section
      aria-label={room.title}
      // A size container: the media preview fills its height (cqh).
      className="relative flex h-full min-w-0 flex-1 flex-col bg-(--chat-bg) [container-type:size]"
      onDragEnter={(event) => {
        if (event.dataTransfer.types.includes("Files") && room.me.canPost)
          setDragging(true);
      }}
      onDragOver={(event) => {
        // Over the message box too: the drop is ours, not the browser's.
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          if (room.me.canPost && !dragging) setDragging(true);
        }
      }}
    >
      {dragging ? (
        // The whole chat, header and message box included, becomes the
        // place to drop.
        <div
          className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-[color-mix(in_srgb,var(--chat-bg)_92%,transparent)] p-6 text-center"
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }}
          onDragLeave={(event) => {
            const to = event.relatedTarget as Node | null;
            if (!to || !event.currentTarget.contains(to)) setDragging(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setDragging(false);
            const files = [...event.dataTransfer.files];
            if (files.length > 0) composerRef.current?.addFiles(files);
          }}
        >
          <span className="pointer-events-none flex size-20 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-(--accent-ink)">
            <FilePlus size={40} aria-hidden="true" />
          </span>
          <span className="pointer-events-none text-[1.05rem] font-semibold text-(--text)">
            Drop files here to send
          </span>
          <span className="pointer-events-none text-[0.85rem] text-(--muted)">
            Photos, videos, voice notes and documents · to {room.title}
          </span>
        </div>
      ) : null}
      {selected ? (
        <SelectionBar
          count={selected.size}
          onCancel={() => setSelected(null)}
          onCopy={() => {
            // WhatsApp's form: one message as it is, several with their
            // date, time and sender, one per line.
            const chosen = (thread.data?.messages ?? []).filter((m) =>
              selected.has(m.seq),
            );
            const text = copiedMessagesText(chosen);
            if (!text) {
              onToast("Only text can be copied.");
              return;
            }
            void copyTextToClipboard(text).then((copied) => {
              if (!copied) {
                onToast("Couldn't copy the messages");
                return;
              }
              // WhatsApp ends the selection once the text is copied.
              setSelected(null);
              onToast(
                chosen.length === 1
                  ? "Message copied"
                  : `${chosen.length} messages copied`,
              );
            });
          }}
          onForward={() =>
            setForwarding({ seqs: [...selected].sort((a, b) => a - b) })
          }
          single={(() => {
            if (selected.size !== 1) return null;
            const [seq] = [...selected];
            const one = (thread.data?.messages ?? []).find(
              (m) => m.seq === seq,
            );
            if (!one || one.deleted) return null;
            const starred = starredIds.has(one.id);
            return {
              starred,
              onReply: room.me.canPost
                ? () => {
                    setSelected(null);
                    onAction("reply", one);
                  }
                : undefined,
              onStar: () => {
                setSelected(null);
                onAction(starred ? "unstar" : "star", one);
              },
              // The menu opens from ⋮ itself, under it, while the message
              // stays chosen (WhatsApp); choosing an action ends the
              // selection. (Ending the selection first and opening the
              // message's menu a render later lost the menu on phones:
              // the selection's Back step was undone on the next frame,
              // and that Back closed the menu that had just opened.)
              more: (
                <MessageMenu
                  message={one}
                  ctx={ctx}
                  outgoing={one.sender?.id === viewerId}
                  trigger={<DotsThreeVertical size={24} />}
                  triggerLabel="More options"
                  triggerTitle="More"
                  triggerClassName={chatIconButton}
                  align="end"
                  omit={["select"]}
                  onAction={(action) => {
                    setSelected(null);
                    onAction(action, one);
                  }}
                />
              ),
            };
          })()}
          onDelete={() => {
            const chosen = (thread.data?.messages ?? []).filter(
              (m) => selected.has(m.seq) && !m.deleted,
            );
            if (chosen.length === 0) {
              onToast("These messages are already deleted.");
              return;
            }
            setDialog({ kind: "delete", messages: chosen });
          }}
        />
      ) : null}
      <ChatHeader
        title={room.title}
        subtitle={subtitle}
        active={
          typing.length > 0 ||
          agentReads ||
          !!(isAssistantRoom
            ? assistant.data?.online && !assistant.data.problem
            : presence?.online)
        }
        avatar={{
          url: roomAvatarUrl(room),
          group: room.kind !== "direct",
          assistant: isAssistantRoom || isAgentRoom,
        }}
        infoLabel={room.kind === "direct" ? "Contact info" : "Group info"}
        onBack={onBack}
        onOpenInfo={onOpenInfo}
        hidden={!!selected}
      >
        {/* One pair, side by side, as the search button on the other pages. */}
        <span className="-mr-1 flex shrink-0">
          <button
            type="button"
            className={headerButton}
            onClick={onOpenSearch}
            aria-label="Search messages"
            title="Search messages"
          >
            <MagnifyingGlass size={20} weight="bold" />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger className={headerButton} aria-label="Menu">
              <DotsThreeVertical size={24} weight="bold" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-56 min-w-0">
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={onOpenInfo}>
                  {room.kind === "direct" ? (
                    <>
                      <User size={18} aria-hidden="true" /> Contact info
                    </>
                  ) : (
                    <>
                      <UsersThree size={18} aria-hidden="true" /> Group info
                    </>
                  )}
                </DropdownMenuItem>
                {room.tasksEnabled ? (
                  <DropdownMenuItem dismissBeforeClick onClick={onOpenTasks}>
                    <ListChecks size={18} aria-hidden="true" /> Tasks
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem
                  onClick={() =>
                    isRoomMuted(room.me)
                      ? myState.mutate(
                          { roomId: room.id, patch: { muteFor: "off" } },
                          { onError: fail },
                        )
                      : setDialog({ kind: "mute" })
                  }
                >
                  {isRoomMuted(room.me) ? (
                    <>
                      <Bell size={18} aria-hidden="true" /> Unmute notifications
                    </>
                  ) : (
                    <>
                      <BellSlash size={18} aria-hidden="true" /> Mute
                      notifications
                    </>
                  )}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    myState.mutate(
                      { roomId: room.id, patch: { pinned: !room.me.pinned } },
                      { onError: fail },
                    )
                  }
                >
                  {room.me.pinned ? (
                    <>
                      <PushPinSlash size={18} aria-hidden="true" /> Unpin chat
                    </>
                  ) : (
                    <>
                      <PushPin size={18} aria-hidden="true" /> Pin chat
                    </>
                  )}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    myState.mutate(
                      {
                        roomId: room.id,
                        patch: { archived: !room.me.archived },
                      },
                      { onError: fail },
                    )
                  }
                >
                  {room.me.archived ? (
                    <>
                      <BoxArrowUp size={18} aria-hidden="true" /> Unarchive chat
                    </>
                  ) : (
                    <>
                      <Archive size={18} aria-hidden="true" /> Archive chat
                    </>
                  )}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    setDialog({ kind: "clear-chat", mode: "clear" })
                  }
                >
                  <Broom size={18} aria-hidden="true" /> Clear chat
                </DropdownMenuItem>
                {room.kind === "direct" && !room.notices ? (
                  <DropdownMenuItem
                    className="text-red-500"
                    onClick={() =>
                      setDialog({ kind: "clear-chat", mode: "delete" })
                    }
                  >
                    <Trash size={18} aria-hidden="true" /> Delete chat
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuGroup>
              {/* The notices chat (sign-in codes) can't be blocked. */}
              {room.kind === "direct" && room.peer && !room.notices ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-red-500"
                    onClick={() => {
                      const userId = room.peer!.id;
                      const set = (blocked: boolean) =>
                        block.mutate({ userId, blocked }, { onError: fail });
                      if (room.me.cannotPostReason === "blocked") set(false);
                      else
                        askFirst(blockQuestion(room.peer!.name), () =>
                          set(true),
                        );
                    }}
                  >
                    <Prohibit size={18} aria-hidden="true" />{" "}
                    {room.me.cannotPostReason === "blocked"
                      ? "Unblock"
                      : "Block"}{" "}
                    {room.peer.name}
                  </DropdownMenuItem>
                </>
              ) : null}
              {room.kind === "team" ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-red-500"
                    onClick={() =>
                      askFirst(leaveGroupQuestion(room.title), () =>
                        leave.mutate(room.id, {
                          onSuccess: onBack,
                          onError: fail,
                        }),
                      )
                    }
                  >
                    <SignOut size={18} aria-hidden="true" /> Exit group
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </ChatHeader>

      {shownPin ? (
        <button
          type="button"
          onClick={() => {
            void jumpTo(shownPin.seq);
            setPinnedIndex((i) => i + 1);
          }}
          // WhatsApp's pinned bar: one short line under the header.
          className="z-10 flex h-10 w-full shrink-0 cursor-pointer items-center gap-2 border-0 border-b border-solid border-(--chat-line) bg-(--chat-panel) px-3 text-left text-(--text) hover:bg-(--chat-hover)"
          aria-label={
            pinned.length > 1
              ? `Pinned message ${(pinnedIndex % pinned.length) + 1} of ${pinned.length}`
              : "Pinned message"
          }
        >
          {pinned.length > 1 ? (
            <span aria-hidden="true" className="flex h-6 flex-col gap-0.5">
              {pinned.map((p, i) => (
                <span
                  key={p.seq}
                  className={cn(
                    "w-0.5 flex-1 rounded-full",
                    i === pinnedIndex % pinned.length
                      ? "bg-(--accent)"
                      : "bg-(--chat-line-strong)",
                  )}
                />
              ))}
            </span>
          ) : null}
          <PushPin
            size={14}
            weight="fill"
            className="shrink-0 text-(--muted)"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate text-[0.84rem] leading-5 text-(--text-secondary)">
            {pinnedPreview(shownPin)}
          </span>
        </button>
      ) : null}
      <VoiceMiniBar roomId={room.id} onJumpTo={(seq) => void jumpTo(seq)} />

      {room.tasksEnabled && (room.openTaskCount ?? 0) > 0 ? (
        <button
          type="button"
          onClick={onOpenTasks}
          className="z-10 flex h-10 w-full shrink-0 cursor-pointer items-center gap-2 border-0 border-b border-solid border-(--chat-line) bg-(--chat-panel) px-3 text-left text-(--text) hover:bg-(--chat-hover)"
        >
          <ListChecks
            size={16}
            className="shrink-0 text-(--accent-ink)"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate text-[0.84rem] leading-5 text-(--text-secondary)">
            {room.openTaskCount} open{" "}
            {room.openTaskCount === 1 ? "task" : "tasks"}
          </span>
        </button>
      ) : null}

      <div
        ref={setMenuBoundary}
        className="relative flex min-h-0 flex-1 flex-col [background:var(--chat-wall,var(--chat-bg))]"
      >
        <div className="chat-wallpaper" aria-hidden="true" />
        {isAgentRoom &&
        agent.data &&
        thread.data &&
        thread.data.messages.length === 0 &&
        outgoing.length === 0 ? (
          <div className="relative flex min-h-0 flex-1 overflow-y-auto">
            <VeoAgentWelcome
              info={agent.data}
              onPick={(text) => composerRef.current?.startWith(text)}
            />
          </div>
        ) : isAssistantRoom &&
          thread.data &&
          thread.data.messages.length === 0 &&
          outgoing.length === 0 ? (
          <div className="relative flex min-h-0 flex-1 overflow-y-auto">
            <AssistantWelcome
              name={assistant.data?.assistant?.name ?? room.title}
              avatarUrl={
                assistant.data?.assistant?.avatarUrl ??
                room.peer?.avatarUrl ??
                null
              }
              online={Boolean(assistant.data?.online)}
              onPick={(prefix) => composerRef.current?.startWith(prefix)}
            />
          </div>
        ) : thread.data ? (
          <MessageList
            roomId={room.id}
            thread={thread.data}
            outgoing={outgoing}
            ctx={ctx}
            unreadAfterSeq={unreadAfterRef.current.seq}
            openedAtSeq={unreadAfterRef.current.openedAtSeq}
            focus={focus}
            loadingOlder={thread.loadingOlder}
            onLoadOlder={() => void thread.loadOlder()}
            onAction={onAction}
            onOpenMedia={(items, index) => {
              // As WhatsApp does: every file of the chat (those loaded),
              // in order, opened at the one tapped.
              const opened = items[index];
              if (!opened) return;
              setViewer({ url: opened.url, id: opened.attachment.id, items });
            }}
            onJumpTo={(seq, from) => void jumpTo(seq, from)}
            onAtBottom={onAtBottom}
            onRetry={(clientId) =>
              retryMessage(client, viewerId, room.id, clientId)
            }
            onDiscard={(clientId) => discardMessage(room.id, clientId)}
            typing={typing}
            recording={recording}
            reading={agentReads}
          />
        ) : offline ? (
          <div className="relative flex flex-1">
            <NeedsInternet />
          </div>
        ) : thread.isError ? (
          <div className="relative flex flex-1">
            <LoadError
              subject="this chat"
              message="Your messages are safe. Check your connection and try again."
              error={thread.error}
              onRetry={() => void thread.refetch()}
            />
          </div>
        ) : (
          <ChatThreadSkeleton />
        )}
      </div>

      {isAgentRoom && agent.data ? <VeoTeamNotice info={agent.data} /> : null}

      {isRequestForMe ? (
        <div className="flex flex-col items-center gap-3 border-t border-solid border-(--chat-line) bg-(--chat-panel) px-4 pt-4 pb-[max(1rem,var(--app-inset-bottom))] min-[641px]:[:root[data-content-layout=framed]_&]:pb-4">
          <p className="m-0 text-center text-[0.9rem] text-(--text-secondary)">
            {room.title} is not in your chats. You both take the same course.
          </p>
          <div className="flex flex-wrap justify-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                const peer = room.peer;
                if (!peer) return;
                askFirst(blockQuestion(peer.name), () =>
                  block.mutate(
                    { userId: peer.id, blocked: true },
                    { onSuccess: onBack, onError: fail },
                  ),
                );
              }}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-solid border-red-500/50 bg-transparent px-5 font-semibold text-red-500 hover:bg-(--chat-hover)"
            >
              <Prohibit size={18} /> Block
            </button>
            <button
              type="button"
              onClick={() =>
                answer.mutate(
                  { roomId: room.id, accept: false },
                  { onSuccess: onBack, onError: fail },
                )
              }
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-solid border-(--chat-line-strong) bg-transparent px-5 font-semibold text-(--text) hover:bg-(--chat-hover)"
            >
              <Flag size={18} /> Decline
            </button>
            <button
              type="button"
              onClick={() =>
                answer.mutate(
                  { roomId: room.id, accept: true },
                  { onError: fail },
                )
              }
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-solid border-(--accent-border) bg-transparent px-5 font-semibold text-(--accent-ink) hover:bg-(--chat-hover)"
            >
              <Check size={18} /> Accept
            </button>
          </div>
        </div>
      ) : (
        <Composer
          ref={composerRef}
          room={room}
          viewerId={viewerId}
          replyTo={replyTo}
          replyGroupName={privateReplyGroup}
          onCancelReply={() => setReplyTo(null)}
          onReplyAgain={setReplyTo}
          editing={editing}
          onDoneEditing={() => setEditing(null)}
          onEditLast={editLast}
          onError={onToast}
          mediaSlot={mediaSlot}
          assistant={isAssistantRoom}
          onOpenScheduled={onOpenScheduled}
        />
      )}

      {/* The send-media screen covers the whole chat, header and message
          box included; files dropped on it still land above it. */}
      <div
        ref={setMediaSlot}
        data-chat-media-slot=""
        className="pointer-events-none absolute inset-0 z-35"
      />

      {dialog?.kind === "task" ? (
        <MessageTaskDialog
          message={dialog.message}
          isDirect={room.kind === "direct"}
          onClose={() => setDialog(null)}
          onToast={onToast}
        />
      ) : null}

      {dialog?.kind === "task-forward" && dialog.message.task?.id ? (
        <ForwardTaskDialog
          task={{
            id: dialog.message.task.id,
            assignee: dialog.message.task.assignee,
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}

      {dialog?.kind === "task-edit" ? (
        <TaskEditDialog
          taskId={dialog.taskId}
          onClose={() => setDialog(null)}
          onSaved={() => onToast("Task updated")}
        />
      ) : null}

      {dialog?.kind === "mute" ? (
        <MuteChatDialog
          onClose={() => setDialog(null)}
          onMute={(muteFor) => {
            setDialog(null);
            myState.mutate(
              { roomId: room.id, patch: { muteFor } },
              { onError: fail },
            );
          }}
        />
      ) : null}
      {dialog?.kind === "clear-chat" ? (
        <ClearChatDialog
          mode={dialog.mode}
          name={room.title}
          onClose={() => setDialog(null)}
          onConfirm={() => {
            const deleteChat = dialog.mode === "delete";
            setDialog(null);
            clearChat.mutate(
              { roomId: room.id, deleteChat },
              { onError: fail },
            );
            if (deleteChat) onBack();
            else onToast("Chat cleared");
          }}
        />
      ) : null}
      {dialog?.kind === "delete" ? (
        <DeleteMessageDialog
          messages={dialog.messages}
          viewerId={viewerId}
          asAdmin={room.me.canModerate || room.me.isHelper}
          onClose={() => setDialog(null)}
          onDelete={(scope) => {
            const seqs = dialog.messages.map((m) => m.seq);
            void (async () => {
              let failed = 0;
              for (const seq of seqs) {
                try {
                  await deleteMessage.mutateAsync({
                    roomId: room.id,
                    seq,
                    scope,
                  });
                } catch (error) {
                  failed += 1;
                  if (seqs.length === 1) fail(error);
                }
              }
              if (seqs.length > 1) {
                onToast(
                  failed === 0
                    ? `${seqs.length} messages deleted`
                    : `${seqs.length - failed} of ${seqs.length} messages deleted. Try the rest again.`,
                );
              }
            })();
            setDialog(null);
            setSelected(null);
            // Deleted from the media viewer: its file is gone from the chat.
            setViewer(null);
          }}
        />
      ) : null}
      {dialog?.kind === "report" ? (
        <ReportDialog
          name={dialog.message.sender?.name ?? "this person"}
          privateChat={room.kind === "direct"}
          onClose={() => setDialog(null)}
          onSubmit={(input) => {
            report.mutate(
              { roomId: room.id, seq: dialog.message.seq, ...input },
              {
                onSuccess: () => onToast("Report sent. Thank you."),
                onError: fail,
              },
            );
            setDialog(null);
          }}
        />
      ) : null}
      {dialog?.kind === "restrict" && dialog.message.sender ? (
        <RestrictDialog
          name={dialog.message.sender.name}
          mode={dialog.mode}
          helperOnly={!room.me.canModerate && room.me.isHelper}
          canRestrictEverywhere={room.me.canModerate}
          onClose={() => setDialog(null)}
          onSubmit={(input) => {
            restrict.mutate(
              {
                userId: dialog.message.sender!.id,
                roomId: input.everywhere ? null : room.id,
                type: dialog.mode,
                durationMinutes: input.durationMinutes,
                reason: input.reason,
              },
              {
                onSuccess: () =>
                  onToast(
                    `${dialog.message.sender!.name} was ${dialog.mode === "mute" ? "muted" : "removed"}.`,
                  ),
                onError: fail,
              },
            );
            setDialog(null);
          }}
        />
      ) : null}
      {/* Copied to the tap by a double tap's like (popLikeIcon). */}
      <span hidden>
        <ThumbsUp ref={likeIconRef} weight="fill" />
      </span>
      {dialog?.kind === "react"
        ? createPortal(
            <ModalOverlay
              role="dialog"
              aria-modal="true"
              aria-label="React"
              className={cn("bg-black/40", CHAT_THEME)}
              onClose={() => setDialog(null)}
            >
              <EmojiPanel
                className="w-[min(22rem,90vw)]"
                onPick={(emoji) => {
                  onAction(`react:${emoji}`, dialog.message);
                  setDialog(null);
                }}
              />
            </ModalOverlay>,
            document.body,
          )
        : null}
      {forwarding ? (
        <ForwardDialog
          fromRoomId={room.id}
          seqs={forwarding.seqs}
          attachmentIds={forwarding.attachmentIds}
          onClose={() => setForwarding(null)}
          onToast={onToast}
          onDone={(roomIds) => {
            setForwarding(null);
            setSelected(null);
            // One chat: open it, as WhatsApp does.
            if (roomIds.length === 1 && roomIds[0] !== room.id) {
              onOpenChat(roomIds[0]!);
            }
          }}
        />
      ) : null}
      {person ? (
        <PersonCard
          person={person.person}
          anchor={person.anchor}
          viewerId={viewerId}
          onMention={
            room.kind !== "direct" && room.me.canPost
              ? (who) => composerRef.current?.mention(who)
              : undefined
          }
          onOpenChat={onOpenChat}
          onMessagePerson={onMessagePerson}
          onClose={() => setPerson(null)}
          onToast={onToast}
        />
      ) : null}
      {viewer ? (
        <MediaViewer
          ctx={ctx}
          onAction={onViewerAction}
          items={viewerItems}
          index={viewerIndex}
          onIndex={(index) => {
            const next = viewerItems[index];
            if (!next) return;
            setViewer(
              (v) =>
                v && {
                  ...v,
                  url: next.url,
                  id: next.attachment.id,
                  moved: true,
                },
            );
          }}
          onClose={closeViewer}
          onNearStart={
            thread.data?.hasMoreBefore
              ? () => void loadEarlierMedia()
              : undefined
          }
        />
      ) : null}
    </section>
  );
}
