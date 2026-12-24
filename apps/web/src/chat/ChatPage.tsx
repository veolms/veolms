import "./chat.css";

import type { ChatMessage } from "@veolms/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router";
import { useQueryClient } from "@tanstack/react-query";

import { ToastNotification } from "../ToastNotification";
import { usePageSearchShortcut } from "../hooks/usePageSearchShortcut";
import { getApiError } from "../lib/api-error";
import { cn } from "../lib/utils";
import { useCurrentUser } from "../services/auth";
import {
  flushReceipts,
  isRoomMuted,
  prefetchChat,
  syncWithRoomList,
  useChatRoom,
  useChatRooms,
  useChatStream,
  useUpdateMyChatState,
} from "../services/chat";
import { ShortcutsDialog } from "../shortcuts/ShortcutsDialog";
import { ChatIconTheme } from "./ChatControls";
import { ChatHome } from "./ChatHome";
import { ChatList, type ListPanel } from "./ChatList";
import { ChatSettingsPanel } from "./ChatSettingsPanel";
import { ChatThreadSkeleton } from "./ChatSkeletons";
import { CHAT_THEME } from "./chatTheme";
import { Conversation } from "./Conversation";
import { DraftConversation, useDraftRoom } from "./DraftConversation";
import { CourseGroupsPanel } from "./CourseGroupsPanel";
import { MessageInfoPanel } from "./MessageInfoPanel";
import { MessageSearchPanel } from "./MessageSearchPanel";
import { RoomInfoPanel } from "./RoomInfoPanel";
import { useChatListWidth } from "./useChatListWidth";
import { useChatPrefs } from "../store/chatPrefs.store";
import { CHAT_TEXT_SIZES, CHAT_WALLPAPERS } from "./chatWallpapers";
import { useChatShortcuts } from "./useChatShortcuts";
import { MOBILE_NAV_KEEP_ATTRIBUTE } from "../shell/academyShellConstants";
import { isSlowOrMeteredConnection } from "../lib/scheduleWarmUp";
import { useCapabilities } from "../services/authorization";
import { useBackDismiss } from "../navigation/useBackDismiss";
import { hasTeamRole } from "../shell/workspaceRole";
import { usePhoneLayout } from "./usePhoneLayout";
import { useStartDirectChat, type DraftChatPerson } from "./useStartDirectChat";

/** History state of a chat opened from the chat list (see `open`). */
const OPENED_FROM_LIST = "veolmsChatFromList";
/** History state of a draft chat: the person's name and picture. */
const DRAFT_PERSON = "veolmsChatDraftPerson";

/** Chats loaded ahead, from the top of the list. */
const WARM_CHATS = 6;

/** Runs `work` when the browser has a quiet moment; returns the cancel. */
function whenIdle(work: () => void): () => void {
  if ("requestIdleCallback" in window) {
    const id = window.requestIdleCallback(work, { timeout: 2_000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(work, 800);
  return () => clearTimeout(id);
}

type Drawer =
  | { kind: "info" }
  | { kind: "search" }
  | { kind: "message"; message: ChatMessage };

/**
 * Chats, laid out like WhatsApp Web and filling the app's main area edge
 * to edge (the shell's padding is taken off while this page is open; see
 * chat.css).
 *
 * Width comes from the main area, not the window (the sidebar may be 76 to
 * 300 px wide), so the panes follow container queries:
 * - under 720 px: one pane at a time (list, or the open chat; on phones the
 *   open chat covers the screen like WhatsApp's mobile app);
 * - from 720 px: the list (30%, dragged wider or narrower on its edge and
 *   remembered) beside the chat;
 * - from 1180 px: group info and message info dock as a third column,
 *   narrower screens slide them over the chat.
 */
export function ChatPage() {
  const { roomId = null } = useParams<{ roomId?: string }>();
  const navigate = useNavigate();
  const capabilities = useCapabilities();
  const canSeeTeam =
    capabilities.can("tasks.read") || capabilities.can("tasks.manage");
  const queryClient = useQueryClient();
  const me = useCurrentUser();
  const viewerId = me.data?.id ?? null;
  // A TA account alone is no team member here (its role is learning).
  const isStaff = hasTeamRole(me.data?.roles);
  useChatStream(viewerId, Boolean(viewerId));
  usePageSearchShortcut("chat-search");

  const areaRef = useRef<HTMLDivElement>(null);
  const { width: listWidth, handleProps } = useChatListWidth(areaRef);
  const rooms = useChatRooms(Boolean(viewerId));
  const room = useChatRoom(roomId);
  const myState = useUpdateMyChatState();
  const [panel, setPanel] = useState<ListPanel>("chats");
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // A file, photo or video saved from a chat: the browser often shows
  // nothing for a moment (a phone none at all), so say it has started.
  // Every download in chat is a link (bubbles, file cards, the viewer, which
  // sits outside this page), so one listener on the document hears them all.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>(
              'a[download], a[href*="download=1"]',
            )
          : null;
      if (link) setToast("Download started");
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [focusComposer, setFocusComposer] = useState(0);
  const [pendingDropFiles, setPendingDropFiles] = useState<{
    roomId: string;
    files: File[];
    token: number;
  } | null>(null);
  // "Go to this message" from search, a report, a starred message or a link
  // (a notification's ?seq=): that chat opens at it, blinking.
  const [jump, setJump] = useState<{
    roomId: string;
    seq: number;
    token: number;
  } | null>(null);
  const jumpIn = useCallback(
    (inRoom: string, seq: number) =>
      setJump((current) => ({
        roomId: inRoom,
        seq,
        token: (current?.token ?? 0) + 1,
      })),
    [],
  );
  const jumpTo = (seq: number) => {
    if (roomId) jumpIn(roomId, seq);
  };
  // A photo or video tapped in the chat's info: the chat's viewer opens at
  // it, over the info (WhatsApp), instead of a new tab.
  const [mediaRequest, setMediaRequest] = useState<{
    url: string;
    token: number;
  } | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  // A private chat not started yet (`/chat?to=<their id>`).
  const draftUserId = roomId ? null : searchParams.get("to");
  /** A chat (or a draft chat) is open in the right pane. */
  const paneOpen = Boolean(roomId ?? draftUserId);
  const linkedSeq = Number(searchParams.get("seq"));
  useEffect(() => {
    if (!roomId || !Number.isInteger(linkedSeq) || linkedSeq <= 0) return;
    jumpIn(roomId, linkedSeq);
    // Once: a reload or Back does not jump again.
    setSearchParams(
      (params) => {
        params.delete("seq");
        return params;
      },
      { replace: true },
    );
  }, [roomId, linkedSeq, jumpIn, setSearchParams]);

  // Old reminder links (`?tasks=1`, `?tasks=all`) now open the Tasks module.
  const tasksLink = searchParams.get("tasks");
  useEffect(() => {
    if (!tasksLink) return;
    void navigate(roomId ? `/tasks?room=${roomId}` : "/tasks", {
      replace: true,
    });
  }, [roomId, tasksLink, navigate]);

  const prefs = useChatPrefs();
  // A file dropped where Chats has no use for it is ignored, not opened by
  // the browser in place of the page (or in a new tab).
  useEffect(() => {
    const ignore = (event: DragEvent) => {
      if (
        event.dataTransfer?.types.includes("Files") &&
        !event.defaultPrevented
      ) {
        event.preventDefault();
        if (event.type === "dragover") event.dataTransfer.dropEffect = "none";
      }
    };
    window.addEventListener("dragover", ignore);
    window.addEventListener("drop", ignore);
    return () => {
      window.removeEventListener("dragover", ignore);
      window.removeEventListener("drop", ignore);
    };
  }, []);

  // The shell's padding comes off while Chats is open (chat.css).
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-chat-page", "");
    return () => root.removeAttribute("data-chat-page");
  }, []);

  // Messages the stream did not carry, and chats it does not cover yet.
  useEffect(() => {
    if (rooms.data) syncWithRoomList(rooms.data.rooms);
  }, [rooms.data]);

  // A chat opened by its address (a notification, a link): its messages are
  // asked for beside its details, not once those are in.
  useEffect(() => {
    if (roomId) prefetchChat(queryClient, roomId);
  }, [queryClient, roomId]);

  // While the browser is idle: the first chats of the list (the ones most
  // likely opened next) and the emoji panel, so opening either is instant.
  const warmedRef = useRef(false);
  useEffect(() => {
    if (warmedRef.current || !rooms.data) return;
    warmedRef.current = true;
    if (isSlowOrMeteredConnection()) return undefined;
    const ids = rooms.data.rooms
      .filter((room) => !room.me.archived)
      .slice(0, WARM_CHATS)
      .map((room) => room.id);
    return whenIdle(() => {
      for (const id of ids) prefetchChat(queryClient, id);
      void import("emoji-picker-react");
    });
  }, [rooms.data, queryClient]);

  const open = useCallback(
    (id: string | null) => {
      void flushReceipts();
      // A chat opened from the list remembers it, so going back steps back
      // to that entry instead of adding the list again.
      navigate(id ? `/chat/${id}` : "/chat", {
        state: id ? { [OPENED_FROM_LIST]: true } : undefined,
      });
    },
    [navigate],
  );

  // On a phone the open chat covers the screen, and the system back button
  // does what the arrow beside its name does: back to the chat list. Before,
  // back went to whatever page came before the chat; for a chat reached
  // with a lesson playing in the mini player, that was the lesson, and the
  // closed video opened again.
  const location = useLocation();
  const phone = usePhoneLayout();
  const historyState = location.state as Record<string, unknown> | null;
  const draftRoom = useDraftRoom(
    draftUserId,
    (historyState?.[DRAFT_PERSON] as DraftChatPerson | null) ?? null,
  );
  const openedFromList = Boolean(historyState?.[OPENED_FROM_LIST]);
  const backLayerOpen = paneOpen && phone;
  const leaveToList = useCallback(() => {
    void flushReceipts();
    if (openedFromList) navigate(-1);
    else navigate("/chat", { replace: true });
  }, [navigate, openedFromList]);
  useBackDismiss({ open: backLayerOpen, onDismiss: leaveToList });
  // The arrow beside the name goes the same way as the system button: it
  // takes the back step, whose dismissal above leaves for the list.
  const backToList = useCallback(() => {
    if (backLayerOpen) window.history.back();
    else open(null);
  }, [backLayerOpen, open]);

  // "Info" from a profile photo: open the chat with its info showing.
  const infoForRef = useRef<string | null>(null);
  useEffect(() => {
    if (roomId && infoForRef.current === roomId) {
      setDrawer({ kind: "info" });
    } else {
      setDrawer(null);
    }
    infoForRef.current = null;
  }, [roomId]);

  // Back closes what is on top first, one step at a time, as on WhatsApp:
  // the chat's info (or search, or message info), then the chat (above);
  // in the list, Settings, Starred, New chat or Archived go back to the
  // list. Without these steps Back left Chats for the page before it.
  useBackDismiss({
    open: Boolean(paneOpen && drawer),
    onDismiss: () => setDrawer(null),
  });
  useBackDismiss({
    open: panel !== "chats",
    onDismiss: () => setPanel("chats"),
  });

  const list = rooms.data?.rooms ?? [];
  const ordered = list.filter((r) => r.me.archived === (panel === "archived"));
  const current = room.data;

  function step(delta: number) {
    if (ordered.length === 0) return;
    const index = ordered.findIndex((r) => r.id === roomId);
    const next = ordered[(index + delta + ordered.length) % ordered.length];
    if (next) open(next.id);
  }

  useChatShortcuts({
    showShortcuts: () => setShortcutsOpen(true),
    newChat: () => setPanel("new"),
    previousChat: () => step(-1),
    nextChat: () => step(1),
    info: () =>
      current &&
      setDrawer((d) => (d?.kind === "info" ? null : { kind: "info" })),
    archive: () =>
      current &&
      myState.mutate({
        roomId: current.id,
        patch: { archived: !current.me.archived },
      }),
    mute: () =>
      current &&
      myState.mutate({
        roomId: current.id,
        // The shortcut mutes for good, or unmutes (the menus offer 8 hours
        // and a week).
        patch: { muteFor: isRoomMuted(current.me) ? "off" : "always" },
      }),
    pin: () =>
      current &&
      myState.mutate({
        roomId: current.id,
        patch: { pinned: !current.me.pinned },
      }),
    escape: () => {
      if (drawer) {
        setDrawer(null);
        return true;
      }
      if (panel !== "chats") {
        setPanel("chats");
        return true;
      }
      if (paneOpen) {
        open(null);
        return true;
      }
      return false;
    },
    typeIntoComposer: () => {
      // Synchronously, so this very key lands in the box.
      if (paneOpen) {
        document
          .getElementById("chat-composer")
          ?.focus({ preventScroll: true });
        setFocusComposer((n) => n + 1);
      }
    },
  });

  // Message (a person's card, a sender, a member, New chat): your chat with
  // them at once, or a draft chat that starts with the first message.
  const openDraft = useCallback(
    (userId: string, person?: DraftChatPerson) => {
      void flushReceipts();
      navigate(`/chat?to=${encodeURIComponent(userId)}`, {
        state: { [OPENED_FROM_LIST]: true, [DRAFT_PERSON]: person ?? null },
      });
    },
    [navigate],
  );
  const { openDirectByUserId } = useStartDirectChat({
    onOpenChat: open,
    onOpenDraft: openDraft,
  });
  const messagePerson = useCallback(
    (person: DraftChatPerson) => {
      setPanel("chats");
      openDirectByUserId(person.id, { person });
    },
    [openDirectByUserId],
  );
  // The draft's chat exists now: it takes the draft's place in history,
  // unless another chat was opened while its first message was on its way.
  const draftUserIdRef = useRef(draftUserId);
  draftUserIdRef.current = draftUserId;
  // Nor after the learner has left Chats altogether.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const openedFromDraft = useCallback(
    (id: string, userId: string) => {
      if (!mountedRef.current || draftUserIdRef.current !== userId) return;
      navigate(`/chat/${id}`, {
        replace: true,
        state: { [OPENED_FROM_LIST]: openedFromList },
      });
    },
    [navigate, openedFromList],
  );

  const back = () => setPanel("chats");
  const listPanel =
    panel === "settings" ? (
      <ChatSettingsPanel
        onBack={back}
        onShowShortcuts={() => setShortcutsOpen(true)}
        onToast={setToast}
      />
    ) : panel === "groups" && isStaff ? (
      <CourseGroupsPanel
        rooms={list}
        onBack={back}
        onToast={setToast}
        onOpen={(id) => {
          setPanel("chats");
          open(id);
        }}
      />
    ) : (
      <ChatList
        rooms={rooms.data?.rooms}
        loading={rooms.isLoading}
        error={rooms.error}
        onRetry={() => void rooms.refetch()}
        requestsCount={rooms.data?.requestsCount ?? 0}
        selectedId={roomId}
        viewerId={viewerId}
        isStaff={isStaff}
        panel={panel}
        onPanel={setPanel}
        onSelect={(id) => open(id)}
        onOpenInfo={(id) => {
          if (id === roomId) {
            setDrawer({ kind: "info" });
            return;
          }
          infoForRef.current = id;
          open(id);
        }}
        onStartDirect={messagePerson}
        onJumpToMessage={(id, seq) => {
          setPanel("chats");
          jumpIn(id, seq);
          open(id);
        }}
        onDropFiles={(targetRoomId, files) => {
          if (files.length === 0) return;
          setPendingDropFiles((prev) => ({
            roomId: targetRoomId,
            files,
            token: (prev?.token ?? 0) + 1,
          }));
          open(targetRoomId);
        }}
        onShowShortcuts={() => setShortcutsOpen(true)}
        onToast={setToast}
      />
    );

  return (
    <ChatIconTheme>
      <div
        ref={areaRef}
        onDragOver={(event) => {
          if (!current || !current.me.canPost) return;
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }}
        onDrop={(event) => {
          if (!current || !current.me.canPost) return;
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          const files = [...event.dataTransfer.files];
          if (files.length === 0) return;
          setPendingDropFiles((prev) => ({
            roomId: current.id,
            files,
            token: (prev?.token ?? 0) + 1,
          }));
        }}
        className={cn(
          CHAT_THEME,
          "@container/chat relative flex overflow-hidden bg-(--chat-panel) text-(--text)",
          // Fills the shell's main area (its padding is off, see chat.css).
          "min-[641px]:absolute min-[641px]:inset-0",
          // Edge to edge it reaches the top and right of the screen: its
          // colour runs under the status bar and the Dynamic Island, its
          // content starts inside them (iPad, a sideways iPhone; 0 elsewhere).
          // Framed, the frame already keeps clear of them.
          "min-[641px]:[:root[data-content-layout=edge-to-edge]_&]:pt-(--app-inset-top) min-[641px]:[:root[data-content-layout=edge-to-edge]_&]:pr-(--app-inset-right)",
          // Phones: a fixed screen down to the bottom bar (58 px + the safe
          // area), so nothing scrolls behind it, as in WhatsApp.
          "max-[640px]:fixed max-[640px]:inset-x-0 max-[640px]:top-0 max-[640px]:bottom-[calc(58px+var(--app-viewport-safe-area-max-bottom,0px))]",
          // It reaches the top and sides of the screen, under the status bar
          // where the app draws edge to edge; its content starts inside them.
          "max-[640px]:pt-(--app-inset-top) max-[640px]:pr-(--app-inset-right) max-[640px]:pl-(--app-inset-left)",
          // An open chat covers the bar too (the bar is z-140): this screen is
          // a stacking context of its own, so its full-screen chat and drawers
          // only rise above the bar when the screen does.
          paneOpen && "max-[640px]:z-150",
        )}
        // On a phone this screen stops at the bottom menu's top edge (or an
        // open chat covers it), so its scrolling must not hide the menu: that
        // left an empty band under the list once a chat was closed.
        {...{ [MOBILE_NAV_KEEP_ATTRIBUTE]: "" }}
        // Settings › Chats: wallpaper, its pattern and the text size.
        data-chat-pattern={prefs.pattern}
        style={
          {
            "--chat-list-w": `${listWidth}px`,
            "--chat-wall": CHAT_WALLPAPERS[prefs.wallpaper].value,
            "--chat-text": CHAT_TEXT_SIZES[prefs.textSize].size,
          } as React.CSSProperties
        }
      >
        <div
          className={cn(
            "relative h-full w-full shrink-0 flex-col border-solid border-(--chat-line) bg-(--chat-panel) @[720px]/chat:flex @[720px]/chat:w-(--chat-list-w) @[720px]/chat:border-r",
            paneOpen ? "hidden" : "flex",
          )}
        >
          {listPanel}
          <div
            {...handleProps}
            title="Drag to resize · double-click to reset"
            className="absolute inset-y-0 -right-1.5 z-20 hidden w-3 cursor-col-resize touch-none outline-none @[720px]/chat:block [&:focus-visible>span]:bg-(--accent) [&:hover>span]:bg-(--accent)"
          >
            <span
              aria-hidden="true"
              className="absolute inset-y-0 left-1.25 w-0.5 bg-transparent transition-colors"
            />
          </div>
        </div>

        <div
          className={cn(
            // Phones: the open chat's own panel colour runs under the status
            // bar and to the sides, the chat inside them (while none is open,
            // this is hidden).
            "max-[640px]:bg-(--chat-panel) max-[640px]:pt-(--app-inset-top) max-[640px]:pr-(--app-inset-right) max-[640px]:pl-(--app-inset-left)",
            "min-w-0 flex-1",
            paneOpen ? "flex" : "hidden @[720px]/chat:flex",
            // Phones: the open chat covers the screen, as in WhatsApp's app.
            paneOpen &&
              "max-[640px]:fixed max-[640px]:inset-0 max-[640px]:z-200",
          )}
        >
          {roomId && current ? (
            <Conversation
              key={current.id}
              room={current}
              viewerId={viewerId}
              onBack={backToList}
              onOpenInfo={() => setDrawer({ kind: "info" })}
              onOpenMessageInfo={(message) =>
                setDrawer({ kind: "message", message })
              }
              onOpenSearch={() => setDrawer({ kind: "search" })}
              onOpenTasks={() =>
                void navigate(
                  `/tasks?room=${current.id}${canSeeTeam ? "&view=team" : ""}`,
                )
              }
              jumpRequest={jump?.roomId === current.id ? jump : null}
              mediaRequest={mediaRequest}
              onOpenChat={(id) => open(id)}
              onMessagePerson={messagePerson}
              onToast={setToast}
              focusComposerToken={focusComposer}
              pendingDropFiles={
                pendingDropFiles?.roomId === current.id
                  ? pendingDropFiles
                  : null
              }
              onConsumePendingDropFiles={() => setPendingDropFiles(null)}
            />
          ) : draftUserId ? (
            <DraftConversation
              key={draftUserId}
              userId={draftUserId}
              viewerId={viewerId}
              person={
                (historyState?.[DRAFT_PERSON] as DraftChatPerson | null) ?? null
              }
              onBack={backToList}
              onOpenInfo={() => setDrawer({ kind: "info" })}
              onOpened={openedFromDraft}
              onToast={setToast}
            />
          ) : roomId && room.isError ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-(--chat-bg) p-8 text-center text-(--muted)">
              <p className="m-0">{getApiError(room.error).message}</p>
              <button
                type="button"
                onClick={() => void room.refetch()}
                disabled={room.isFetching}
                className="cursor-pointer border-0 bg-transparent font-semibold text-(--accent-ink) underline"
              >
                Try again
              </button>
              <button
                type="button"
                onClick={() => open(null)}
                className="cursor-pointer border-0 bg-transparent font-semibold text-(--accent-ink) underline"
              >
                Back to chats
              </button>
            </div>
          ) : roomId ? (
            <div className="relative flex flex-1 flex-col bg-(--chat-bg)">
              <div className="h-16 border-b border-solid border-(--chat-line) bg-(--chat-panel)" />
              <ChatThreadSkeleton />
            </div>
          ) : (
            <ChatHome
              isStaff={isStaff}
              onNewChat={() => setPanel("new")}
              onStarred={() => setPanel("starred")}
              onSettings={() => setPanel("settings")}
              onCourseGroups={() => setPanel("groups")}
            />
          )}
        </div>

        {(roomId ? current : draftRoom) && drawer ? (
          <div
            className={cn(
              "absolute inset-y-0 right-0 z-30 flex w-full border-l border-solid border-(--chat-line) shadow-[-8px_0_24px_rgb(0_0_0/0.18)]",
              "min-[641px]:[:root[data-content-layout=edge-to-edge]_&]:bg-(--chat-panel) min-[641px]:[:root[data-content-layout=edge-to-edge]_&]:pt-(--app-inset-top) min-[641px]:[:root[data-content-layout=edge-to-edge]_&]:pr-(--app-inset-right) min-[641px]:[:root[data-content-layout=edge-to-edge]_&]:pb-(--app-inset-bottom)",
              "@[720px]/chat:w-95 @[1180px]/chat:static @[1180px]/chat:[:root[data-content-layout=edge-to-edge]_&]:pt-0 @[1180px]/chat:[:root[data-content-layout=edge-to-edge]_&]:pr-0 @[1180px]/chat:w-[clamp(340px,30%,440px)] @[1180px]/chat:shrink-0 @[1180px]/chat:shadow-none",
              // Phones: full screen, its colour under the status bar, the home
              // indicator and the sides, its content inside them.
              "max-[640px]:fixed max-[640px]:z-210 max-[640px]:bg-(--chat-panel) max-[640px]:pt-(--app-inset-top) max-[640px]:pr-(--app-inset-right) max-[640px]:pb-(--app-inset-bottom) max-[640px]:pl-(--app-inset-left)",
            )}
          >
            {drawer.kind === "info" ? (
              <RoomInfoPanel
                draft={!roomId}
                room={(roomId ? current : draftRoom)!}
                viewerId={viewerId}
                onClose={() => setDrawer(null)}
                onOpenChat={(id) => open(id)}
                onMessagePerson={messagePerson}
                onToast={setToast}
                onJumpTo={jumpTo}
                onOpenMedia={(url) =>
                  setMediaRequest((current) => ({
                    url,
                    token: (current?.token ?? 0) + 1,
                  }))
                }
              />
            ) : !roomId || !current ? null : drawer.kind === "search" ? (
              <MessageSearchPanel
                roomId={current.id}
                onClose={() => setDrawer(null)}
                onJumpTo={(seq) => {
                  jumpTo(seq);
                  // On a phone the panel covers the chat: close it so the
                  // message (and its blink) is on screen, as in WhatsApp.
                  if (phone) setDrawer(null);
                }}
              />
            ) : (
              <MessageInfoPanel
                roomId={current.id}
                message={drawer.message}
                isDirect={current.kind === "direct"}
                onClose={() => setDrawer(null)}
              />
            )}
          </div>
        ) : null}

        {shortcutsOpen ? (
          <ShortcutsDialog
            place="chat"
            onClose={() => setShortcutsOpen(false)}
          />
        ) : null}
        <ToastNotification message={toast} onDismiss={() => setToast(null)} />
      </div>
    </ChatIconTheme>
  );
}
