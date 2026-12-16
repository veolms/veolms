import { ArchiveIcon as Archive } from "@phosphor-icons/react/Archive";
import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { BellSlashIcon as BellSlash } from "@phosphor-icons/react/BellSlash";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { ChecksIcon as Checks } from "@phosphor-icons/react/Checks";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { GearSixIcon as GearSix } from "@phosphor-icons/react/GearSix";
import { KeyboardIcon as Keyboard } from "@phosphor-icons/react/Keyboard";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { NotePencilIcon as NotePencil } from "@phosphor-icons/react/NotePencil";
import { ProhibitIcon as Prohibit } from "@phosphor-icons/react/Prohibit";
import { PushPinIcon as PushPin } from "@phosphor-icons/react/PushPin";
import { SignOutIcon as SignOut } from "@phosphor-icons/react/SignOut";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import { StarIcon as Star } from "@phosphor-icons/react/Star";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useQueryClient } from "@tanstack/react-query";
import {
  CHAT_TEAM_ROOM_TITLE_MAX,
  type ChatRoomSummary,
} from "@veolms/contracts";
import { getApiError } from "../lib/api-error";
import { useCapabilities } from "../services/authorization";
import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { FilterChips } from "../components/FilterChips";
import { LoadingSpinnerIcon } from "../components/LoadingSpinner";
import { useDebounce } from "../hooks/useDebounce";
import { fuzzyMatches } from "../lib/fuzzySearch";
import { cn } from "../lib/utils";
import { productName } from "../routing/routeDescriptors";
import {
  isRoomMuted,
  markRoomRead,
  prefetchChat,
  queueReceipt,
  useBlockUser,
  useChatCandidates,
  useClearChat,
  useCreateTeamRoom,
  useLeaveChat,
  useRefreshChatRooms,
  useStarredMessages,
  useTypingNames,
  useUpdateMyChatState,
} from "../services/chat";
import { AllTasksPanel } from "./AllTasksPanel";
import { useChatDraft } from "../store/chatDrafts.store";
import { useTouchLongPress } from "../storage/useTouchLongPress";
import { useAssistantInfo, useAssistantRoomId } from "../services/assistant";
import { AssistantStartRow } from "./assistant/AssistantStartRow";
import { ChatAvatar } from "./ChatAvatar";
import { ClearChatDialog, MuteChatDialog } from "./ChatDialogs";
import { roomAvatarUrl } from "./chatIcon";
import { chatIconButton, ListPanelHeader } from "./ChatControls";
import { StatusTicks } from "./ChatTicks";
import { teamBadge } from "../team/teamBadge";
import { listTime, messageTime, plainPreview } from "./chatFormat";
import { ChatListSkeleton } from "./ChatSkeletons";
import { NotificationsPrompt } from "./NotificationsPrompt";
import { useHideOnScrollDown } from "./useHideOnScrollDown";
import { usePullToRefresh } from "./usePullToRefresh";
import { ProfilePhotoPreview } from "./ProfilePhotoPreview";
import type { DraftChatPerson } from "./useStartDirectChat";
import {
  SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS,
  SearchShortcutHint,
} from "../searchShortcut";

type Filter = "all" | "unread" | "courses" | "direct" | "requests";
export type ListPanel =
  | "chats"
  | "archived"
  | "new"
  | "newGroup"
  | "starred"
  | "tasks"
  | "settings"
  | "groups";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "courses", label: "Groups" },
  { id: "direct", label: "Direct" },
  { id: "requests", label: "Requests" },
];

/** The rounded search box at the top of the list panels. */
function SearchBox({
  id,
  value,
  placeholder,
  label,
  autoFocus = false,
  onChange,
  onEnter,
  onEscape,
  shortcut = false,
}: {
  id?: string;
  value: string;
  placeholder: string;
  label: string;
  autoFocus?: boolean;
  onChange: (value: string) => void;
  onEnter?: () => void;
  onEscape?: () => void;
  /** The chat list's own search: Ctrl+K (⌘K on a Mac) jumps to it. */
  shortcut?: boolean;
}) {
  return (
    <label className="mx-3 mb-2 flex h-10 shrink-0 items-center gap-3 rounded-full bg-(--chat-input) px-4 focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-(--accent)">
      <MagnifyingGlass
        size={18}
        className="shrink-0 text-(--muted)"
        aria-hidden="true"
      />
      <span className="sr-only">{label}</span>
      <input
        id={id}
        autoFocus={autoFocus}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        data-search-shortcut-target={shortcut ? "" : undefined}
        aria-keyshortcuts={
          shortcut ? SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS : undefined
        }
        className="min-w-0 flex-1 border-0 bg-transparent text-[0.9rem] text-(--text) outline-none placeholder:text-(--muted) supports-[-webkit-touch-callout:none]:text-base"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            if (value) onChange("");
            else onEscape?.();
          }
          if (event.key === "Enter") onEnter?.();
        }}
      />
      {shortcut && !value ? <SearchShortcutHint /> : null}
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--muted) hover:text-(--text)"
        >
          <X size={16} />
        </button>
      ) : null}
    </label>
  );
}

export function ChatList({
  rooms,
  loading,
  requestsCount,
  selectedId,
  viewerId,
  isStaff,
  panel,
  onPanel,
  onSelect,
  onOpenInfo,
  onStartDirect,
  onJumpToMessage,
  onShowShortcuts,
  onToast,
}: {
  rooms: ChatRoomSummary[] | undefined;
  loading: boolean;
  requestsCount: number;
  selectedId: string | null;
  viewerId: string | null;
  isStaff: boolean;
  panel: ListPanel;
  onPanel: (panel: ListPanel) => void;
  onSelect: (roomId: string) => void;
  onOpenInfo: (roomId: string) => void;
  onStartDirect: (person: DraftChatPerson) => void;
  onJumpToMessage: (roomId: string, seq: number) => void;
  onShowShortcuts: () => void;
  onToast: (message: string) => void;
}) {
  const [search, setSearch] = useState("");
  const assistant = useAssistantInfo();
  const assistantUserId = assistant.data?.assistant?.userId ?? null;
  const [filter, setFilter] = useState<Filter>("all");
  const filterBar = useHideOnScrollDown();
  const refreshRooms = useRefreshChatRooms();
  const pull = usePullToRefresh(
    async () => {
      if (!(await refreshRooms()))
        onToast("Couldn't refresh your chats. Check your connection.");
    },
    panel === "chats" || panel === "archived",
  );
  // WhatsApp's search also finds people to start a chat with: by name,
  // @username, mobile number or e-mail (see the server for what matches).
  const peopleTerm = useDebounce(search.trim(), 300);
  const people = useChatCandidates(
    peopleTerm,
    peopleTerm.length >= 2 && panel === "chats",
  );

  if (panel === "new") {
    return (
      <NewChatPanel
        onBack={() => onPanel("chats")}
        onStartDirect={onStartDirect}
        onNewGroup={() => onPanel("newGroup")}
      />
    );
  }
  if (panel === "newGroup") {
    return (
      <NewGroupPanel
        onBack={() => onPanel("new")}
        onCreated={(roomId) => {
          onPanel("chats");
          onSelect(roomId);
        }}
      />
    );
  }
  if (panel === "tasks") {
    return (
      <AllTasksPanel
        viewerId={viewerId}
        onBack={() => onPanel("chats")}
        onOpen={onJumpToMessage}
        onToast={onToast}
      />
    );
  }
  if (panel === "starred") {
    return (
      <StarredPanel onBack={() => onPanel("chats")} onOpen={onJumpToMessage} />
    );
  }

  const archivedView = panel === "archived";
  const unreadChats = (rooms ?? []).filter(
    (room) => room.unreadCount > 0 && !room.me.archived,
  ).length;
  // A group its admins turned off goes with the archived chats too.
  const isArchived = (room: ChatRoomSummary) =>
    room.me.archived || room.status === "archived";
  const archivedCount = rooms?.filter(isArchived).length ?? 0;
  const listedRoomIds = new Set((rooms ?? []).map((room) => room.id));
  const term = search.trim();
  const visible = (rooms ?? []).filter((room) => {
    // A private chat joins the list with its first message, as in WhatsApp:
    // opening someone's chat from their name or profile adds nothing.
    if (room.kind === "direct" && room.lastSeq === 0) return false;
    if (isArchived(room) !== archivedView) return false;
    // Loose, like the app's other search boxes: typos, parts of words and
    // any order ("bhupsh", "node backend") still find the chat.
    if (
      term &&
      !fuzzyMatches(
        term,
        room.title,
        room.peer?.name,
        room.lastMessage?.preview,
      )
    )
      return false;
    if (archivedView) return true;
    if (filter === "unread") return room.unreadCount > 0;
    if (filter === "courses") return room.kind !== "direct";
    if (filter === "direct")
      return room.kind === "direct" && room.directStatus !== "requested";
    if (filter === "requests")
      return (
        room.kind === "direct" &&
        room.directStatus === "requested" &&
        room.requestedByMe === false
      );
    return true;
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      {archivedView ? (
        <ListPanelHeader title="Archived" onBack={() => onPanel("chats")} />
      ) : (
        <div className="@container/chat-head flex h-16 shrink-0 items-center gap-0.5 pr-2 pl-5">
          <h1 className="m-0 min-w-0 flex-1 truncate text-[1.2rem] @[18rem]/chat-head:text-[1.4rem] font-bold tracking-[-0.01em] text-(--text)">
            {productName} Chats
          </h1>
          {isStaff ? (
            <button
              type="button"
              className={chatIconButton}
              onClick={() => onPanel("groups")}
              aria-label="Course groups"
              title="Course groups"
            >
              <UsersThree size={24} />
            </button>
          ) : null}
          <button
            type="button"
            className={chatIconButton}
            onClick={() => onPanel("new")}
            aria-label="New chat"
            title="New chat (Ctrl+Alt+N)"
          >
            <NotePencil size={24} />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger className={chatIconButton} aria-label="Menu">
              <DotsThreeVertical size={24} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 min-w-0">
              {isStaff ? (
                <DropdownMenuItem onClick={() => onPanel("groups")}>
                  <UsersThree size={18} aria-hidden="true" /> Course groups
                </DropdownMenuItem>
              ) : null}
              {isStaff ? (
                <DropdownMenuItem onClick={() => onPanel("tasks")}>
                  <ListChecks size={18} aria-hidden="true" /> Tasks
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onClick={() => onPanel("starred")}>
                <Star size={18} aria-hidden="true" /> Starred messages
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onPanel("archived")}>
                <Archive size={18} aria-hidden="true" /> Archived chats
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => onPanel("settings")}>
                <GearSix size={18} aria-hidden="true" /> Settings
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onShowShortcuts}>
                <Keyboard size={18} aria-hidden="true" /> Keyboard shortcuts
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}

      <SearchBox
        id="chat-search"
        value={search}
        onChange={setSearch}
        label="Search chats"
        placeholder={
          archivedView ? "Search archived chats" : "Search or start a new chat"
        }
        onEnter={() => visible[0] && onSelect(visible[0].id)}
        shortcut
      />

      {!archivedView ? <NotificationsPrompt onToast={onToast} /> : null}
      {archivedView ? (
        <p className="m-0 mx-5 mb-2 text-[0.8rem] leading-snug text-(--muted)">
          Archived chats stay here when new messages arrive. Unarchive one from
          its menu.
        </p>
      ) : null}

      {/* Pull down to refresh (phones): the disc comes down over the top of
          the list, as the browser's own does on other pages. */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          ref={pull.discRef}
          aria-hidden={!pull.refreshing}
          role={pull.refreshing ? "status" : undefined}
          aria-label={pull.refreshing ? "Refreshing chats" : undefined}
          // Starts hidden above the edge; usePullToRefresh moves it from here.
          className="pointer-events-none absolute top-2 left-1/2 z-20 -ml-5 flex size-10 items-center justify-center rounded-full bg-(--chat-in) text-(--accent-ink) opacity-0 shadow-[0_2px_8px_rgb(0_0_0/0.25)] [transform:translateY(-40px)]"
        >
          {pull.refreshing ? (
            <LoadingSpinnerIcon size={22} className="text-(--accent-ink)" />
          ) : (
            <span ref={pull.iconRef} className="flex">
              <ArrowClockwise size={22} />
            </span>
          )}
        </div>
        <div
          ref={pull.scrollerRef}
          className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 [scrollbar-gutter:stable]"
          onScroll={archivedView ? undefined : filterBar.onScroll}
        >
          {!archivedView ? (
            // WhatsApp's filters: they ride on top of the list, slide away
            // while you scroll down and come back when you scroll up.
            <div
              className={cn(
                "sticky top-0 z-10 -mx-2 bg-(--chat-panel) transition-transform duration-200 ease-out motion-reduce:transition-none",
                filterBar.hidden && "-translate-y-full",
              )}
              onFocus={filterBar.show}
            >
              <FilterChips
                ariaLabel="Filter chats"
                value={filter}
                onChange={setFilter}
                // The chosen chip's glow is kept short here: the bar sits
                // right on the first row (Archived), and the usual glow ran
                // over it and was cut at the row's edge (24 Nov 2026).
                className="px-3 pt-2 pb-3 [&>[aria-selected=true]]:shadow-[0_1px_3px_rgb(0_0_0/28%),0_3px_8px_color-mix(in_srgb,var(--accent)_22%,transparent)]!"
                items={FILTERS.filter(
                  (item) => item.id !== "requests" || requestsCount > 0,
                ).map((item) => ({
                  id: item.id,
                  // How many asked to chat stays in sight (as it always was).
                  label:
                    item.id === "requests"
                      ? `${item.label} ${requestsCount}`
                      : item.label,
                  count: item.id === "unread" ? unreadChats : undefined,
                }))}
              />
            </div>
          ) : null}
          {!archivedView && filter === "all" && !term ? (
            <AssistantStartRow
              listedRoomIds={listedRoomIds}
              onOpen={onSelect}
              onError={onToast}
            />
          ) : null}
          {!archivedView && archivedCount > 0 && filter === "all" && !term ? (
            <button
              type="button"
              onClick={() => onPanel("archived")}
              className="flex h-13 w-full cursor-pointer items-center gap-3 rounded-xl border-0 bg-transparent px-2.5 text-left text-(--text) hover:bg-(--chat-hover)"
            >
              <span className="flex size-12 shrink-0 items-center justify-center">
                <Archive
                  size={22}
                  className="text-(--accent-ink)"
                  aria-hidden="true"
                />
              </span>
              <span className="flex-1 text-[0.98rem]">Archived</span>
              <span className="pr-1 text-[0.8rem] font-semibold text-(--accent-ink)">
                {archivedCount}
              </span>
            </button>
          ) : null}
          {loading && !rooms ? <ChatListSkeleton /> : null}
          <ul
            className="m-0 flex list-none flex-col gap-0.5 p-0"
            aria-label="Chats"
          >
            {visible.map((room) => (
              <ChatRow
                key={room.id}
                room={room}
                selected={room.id === selectedId}
                viewerId={viewerId}
                onSelect={onSelect}
                onOpenInfo={onOpenInfo}
              />
            ))}
          </ul>
          {!archivedView &&
          peopleTerm.length >= 2 &&
          (people.data?.results.length ?? 0) > 0 ? (
            <section aria-label="People">
              <h3 className="m-0 px-3 pt-4 pb-1.5 text-[0.82rem] font-semibold text-(--accent-ink)">
                People
              </h3>
              <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                {people.data!.results.map((person) => {
                  const roleLabel =
                    teamBadge(person.role, person.title) ?? "Learner";
                  const identityLabel = formatPersonSubline(
                    person.username,
                    roleLabel,
                  );
                  return (
                    <li key={person.id}>
                      <button
                        type="button"
                        onClick={() =>
                          onStartDirect({
                            id: person.id,
                            name: person.name,
                            avatarUrl: person.avatarUrl,
                          })
                        }
                        title={formatPersonTooltip(
                          person.name,
                          person.username,
                        )}
                        className="flex h-16 w-full cursor-pointer items-center gap-3 rounded-xl border-0 bg-transparent px-2.5 text-left text-(--text) hover:bg-(--chat-hover)"
                      >
                        <ChatAvatar
                          name={person.name}
                          url={person.avatarUrl}
                          assistant={person.id === assistantUserId}
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-[0.98rem]">
                            {person.name}
                          </span>
                          <span className="block truncate text-[0.8rem] text-(--muted)">
                            {identityLabel}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          {rooms &&
          visible.length === 0 &&
          !(
            peopleTerm.length >= 2 && (people.data?.results.length ?? 0) > 0
          ) ? (
            <div className="px-8 py-12 text-center">
              <p className="m-0 text-[0.9rem] text-(--muted)">
                {term
                  ? `No chats match “${search.trim()}”.`
                  : archivedView
                    ? "No archived chats."
                    : filter === "unread"
                      ? "No unread chats. You’re all caught up."
                      : filter === "requests"
                        ? "No message requests."
                        : filter !== "all"
                          ? "Nothing here yet."
                          : isStaff
                            ? "No chats yet. Turn on a course group or start a chat."
                            : "No chats yet. Your course groups appear here once their instructor turns chat on."}
              </p>
              {!term && !archivedView && filter === "all" ? (
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {isStaff ? (
                    <button
                      type="button"
                      onClick={() => onPanel("groups")}
                      className="h-9 cursor-pointer rounded-full border-0 bg-(--accent) px-4 text-[0.85rem] font-semibold text-(--on-accent)"
                    >
                      Course groups
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onPanel("new")}
                    className="h-9 cursor-pointer rounded-full border border-solid border-(--chat-line-strong) bg-transparent px-4 text-[0.85rem] font-semibold text-(--text)"
                  >
                    New chat
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ChatRow({
  room,
  selected,
  viewerId,
  onSelect,
  onOpenInfo,
}: {
  room: ChatRoomSummary;
  selected: boolean;
  viewerId: string | null;
  onSelect: (roomId: string) => void;
  onOpenInfo: (roomId: string) => void;
}) {
  const client = useQueryClient();
  const assistantRoomId = useAssistantRoomId();
  const [photoOpen, setPhotoOpen] = useState(false);
  const myState = useUpdateMyChatState();
  const block = useBlockUser();
  const leave = useLeaveChat();
  const clearChat = useClearChat();
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [choosingMute, setChoosingMute] = useState(false);
  const typing = useTypingNames(room.id);
  // An unsent message shows instead of the last one (WhatsApp, Telegram).
  const draft = useChatDraft(room.id);
  const showDraft = Boolean(draft) && !selected;
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuMounted, setMenuMounted] = useState(false);
  const openMenu = () => {
    setMenuMounted(true);
    setMenuOpen(true);
  };
  // WhatsApp: a finger held on a chat opens its actions (a short buzz), and
  // the lift does not also open the chat; a scroll is not a hold.
  const longPress = useTouchLongPress(openMenu);
  // Files held over a chat for a moment open it, ready for the drop.
  const dragOpenTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const stopDragOpen = () => {
    if (dragOpenTimer.current) clearTimeout(dragOpenTimer.current);
    dragOpenTimer.current = null;
    setDragOver(false);
  };
  const last = room.lastMessage;
  const mine = Boolean(last && viewerId && last.senderId === viewerId);
  const unread = room.unreadCount > 0;
  const muted = isRoomMuted(room.me);
  const isRequest =
    room.kind === "direct" &&
    room.directStatus === "requested" &&
    room.requestedByMe === false;
  // Only while it is newer than the last message (a message that came after
  // it takes the line back).
  const reaction =
    room.lastReaction &&
    (!last || new Date(room.lastReaction.at) > new Date(last.createdAt))
      ? room.lastReaction
      : null;
  const reactionText = reaction
    ? `${
        reaction.byId === viewerId
          ? "You reacted"
          : room.kind === "direct"
            ? "Reacted"
            : `${reaction.byName.split(" ")[0]} reacted`
      } ${reaction.emoji} to: "${plainPreview(reaction.preview)}"`
    : null;
  const preview = reactionText
    ? reactionText
    : last
      ? last.deleted
        ? mine
          ? "You deleted this message"
          : "This message was deleted"
        : `${room.kind !== "direct" && last.senderName && !mine ? `${last.senderName.split(" ")[0]}: ` : ""}${plainPreview(last.preview)}`
      : room.kind === "direct"
        ? ""
        : "No messages yet";

  const setState = (patch: Parameters<typeof myState.mutate>[0]["patch"]) =>
    myState.mutate({ roomId: room.id, patch });

  return (
    <li
      className={cn(
        "group/row relative",
        // A held finger opens the menu, not the phone's own text selection
        // and callout.
        "[-webkit-touch-callout:none] [@media(hover:none)]:select-none",
      )}
      // Only presses on the row itself: its menu, dialogs and photo preview
      // are portals, and their events reach here through React too.
      onPointerDown={(event) => {
        if (event.currentTarget.contains(event.target as Node))
          longPress.onPointerDown(event);
      }}
      onPointerMove={longPress.onPointerMove}
      onPointerUp={longPress.onPointerUp}
      onPointerCancel={longPress.onPointerCancel}
      onClickCapture={(event) => {
        if (event.currentTarget.contains(event.target as Node))
          longPress.onClickCapture(event);
      }}
      onContextMenu={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return;
        longPress.onContextMenu(event);
        // A finger held: its hold opens the menu.
        if (event.defaultPrevented) return;
        // A right click (or the menu key) opens the same menu.
        event.preventDefault();
        openMenu();
      }}
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragOver(true);
        if (selected || dragOpenTimer.current) return;
        dragOpenTimer.current = setTimeout(() => {
          dragOpenTimer.current = null;
          onSelect(room.id);
        }, 500);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        // Dropped on the row itself: nothing to do with it (no new tab).
        event.preventDefault();
        event.dataTransfer.dropEffect = "none";
      }}
      onDragLeave={(event) => {
        const to = event.relatedTarget as Node | null;
        if (!to || !event.currentTarget.contains(to)) stopDragOpen();
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        stopDragOpen();
      }}
    >
      {/* The picture opens the profile photo (WhatsApp), not the chat. */}
      <button
        type="button"
        onClick={() => setPhotoOpen(true)}
        aria-label={`View ${room.title}'s photo`}
        className="absolute top-3 left-2.5 z-10 size-12 cursor-pointer rounded-full border-0 bg-transparent p-0"
      />
      {photoOpen ? (
        <ProfilePhotoPreview
          name={room.title}
          url={roomAvatarUrl(room)}
          group={room.kind !== "direct"}
          assistant={room.id === assistantRoomId}
          onClose={() => setPhotoOpen(false)}
          onMessage={() => {
            setPhotoOpen(false);
            onSelect(room.id);
          }}
          onInfo={() => {
            setPhotoOpen(false);
            onOpenInfo(room.id);
          }}
        />
      ) : null}
      <button
        type="button"
        onClick={() => onSelect(room.id)}
        // Start loading before the click lands: opening is then instant.
        onPointerEnter={() => prefetchChat(client, room.id)}
        onTouchStart={() => prefetchChat(client, room.id)}
        onFocus={() => prefetchChat(client, room.id)}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex h-18 w-full cursor-pointer items-center gap-3 rounded-xl border-0 px-2.5 text-left text-(--text) transition-colors",
          selected || dragOver
            ? "bg-(--chat-selected)"
            : menuOpen
              ? "bg-(--chat-hover)"
              : "bg-transparent hover:bg-(--chat-hover)",
        )}
      >
        <ChatAvatar
          name={room.title}
          url={roomAvatarUrl(room)}
          group={room.kind !== "direct"}
          assistant={room.id === assistantRoomId}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-baseline gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-[1rem]",
                unread ? "font-semibold" : "font-medium",
              )}
            >
              {room.title}
            </span>
            {room.openTaskCount ? (
              <span
                className="shrink-0 rounded-full bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] px-2 text-[0.7rem] leading-5 font-semibold text-(--accent-ink) tabular-nums"
                aria-label={`${room.openTaskCount} open ${room.openTaskCount === 1 ? "task" : "tasks"}`}
              >
                {room.openTaskCount}{" "}
                {room.openTaskCount === 1 ? "task" : "tasks"}
              </span>
            ) : null}
            <span
              className={cn(
                "shrink-0 text-[0.74rem] tabular-nums",
                unread && !muted
                  ? "font-semibold text-(--accent-ink)"
                  : "text-(--muted)",
              )}
            >
              {last ? listTime(last.createdAt) : ""}
            </span>
          </span>
          <span className="flex h-5 items-center gap-1 text-[0.86rem] text-(--muted)">
            {typing.length > 0 ? (
              <span className="min-w-0 flex-1 truncate font-medium text-(--accent-ink)">
                {room.kind === "direct"
                  ? "typing…"
                  : `${typing[0]!.split(" ")[0]} is typing…`}
              </span>
            ) : (
              <>
                {mine && last && !last.deleted && !showDraft ? (
                  <StatusTicks
                    seq={last.seq}
                    deliveredSeq={room.peerDeliveredSeq}
                    readSeq={room.peerReadSeq}
                  />
                ) : null}
                {last?.deleted ? (
                  <Prohibit size={14} className="shrink-0" aria-hidden="true" />
                ) : null}
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    last?.deleted && "italic",
                    unread && !muted && "text-(--text-secondary)",
                  )}
                >
                  {showDraft ? (
                    <>
                      <span className="font-semibold text-red-500">
                        Draft:{" "}
                      </span>
                      {plainPreview(draft!)}
                    </>
                  ) : (
                    <>
                      {isRequest ? (
                        <span className="font-semibold text-(--accent-ink)">
                          Message request ·{" "}
                        </span>
                      ) : null}
                      {preview}
                    </>
                  )}
                </span>
              </>
            )}
            {/* Room for the hover chevron, as in WhatsApp: whenever the
                chevron shows (hover, focus, open menu). After Mute or Pin
                the focus goes back to the chevron, which then sat on top of
                the muted and pinned icons. */}
            <span
              className={cn(
                "flex shrink-0 items-center gap-1 group-hover/row:mr-7 group-focus-within/row:mr-7",
                menuOpen && "mr-7",
              )}
            >
              {muted ? (
                <BellSlash size={16} className="shrink-0" aria-label="Muted" />
              ) : null}
              {room.me.pinned ? (
                <PushPin
                  size={16}
                  weight="fill"
                  className="shrink-0"
                  aria-label="Pinned"
                />
              ) : null}
              {unread ? (
                <span
                  className={cn(
                    "min-w-5 rounded-full px-1.5 text-center text-[0.72rem] leading-5 font-bold tabular-nums",
                    muted
                      ? "bg-(--chat-line-strong) text-(--text)"
                      : "bg-(--accent) text-(--on-accent)",
                  )}
                  aria-label={`${room.unreadCount} unread`}
                >
                  {room.unreadCount > 99 ? "99+" : room.unreadCount}
                </span>
              ) : null}
            </span>
          </span>
        </span>
      </button>
      {/* Shown at once, not slid in: the message's chevron (MessageBubble)
          says what a moving piece does to the rest of the page. */}
      <div
        className={cn(
          "absolute right-2 bottom-3 opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100",
          menuOpen && "opacity-100",
        )}
      >
        {menuMounted ? (
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger
              aria-label={`Chat options for ${room.title}`}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--muted) hover:text-(--text)"
            >
              <CaretDown size={18} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56 min-w-0">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  onClick={() => setState({ archived: !room.me.archived })}
                >
                  <Archive size={18} aria-hidden="true" />
                  {room.me.archived ? "Unarchive chat" : "Archive chat"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    muted ? setState({ muteFor: "off" }) : setChoosingMute(true)
                  }
                >
                  <BellSlash size={18} aria-hidden="true" />
                  {muted ? "Unmute notifications" : "Mute notifications"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setState({ pinned: !room.me.pinned })}
                >
                  <PushPin size={18} aria-hidden="true" />
                  {room.me.pinned ? "Unpin chat" : "Pin chat"}
                </DropdownMenuItem>
                {unread ? (
                  <DropdownMenuItem
                    onClick={() => {
                      queueReceipt(room.id, { readSeq: room.lastSeq });
                      markRoomRead(client, room.id, room.lastSeq);
                    }}
                  >
                    <Checks size={18} aria-hidden="true" /> Mark as read
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuGroup>
              {/* The notices chat (sign-in codes) can't be blocked. */}
              {room.kind === "direct" && room.peer && !room.notices ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-red-500"
                    onClick={() =>
                      block.mutate({
                        userId: room.peer!.id,
                        blocked: room.me.cannotPostReason !== "blocked",
                      })
                    }
                  >
                    <Prohibit size={18} aria-hidden="true" />
                    {room.me.cannotPostReason === "blocked"
                      ? "Unblock"
                      : "Block"}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="text-red-500"
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash size={18} aria-hidden="true" /> Delete chat
                  </DropdownMenuItem>
                </>
              ) : null}
              {room.kind === "team" ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-red-500"
                    onClick={() => leave.mutate(room.id)}
                  >
                    <SignOut size={18} aria-hidden="true" /> Exit group
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          // The menu mounts on first use, so a long chat list stays light.
          // (Delete chat asks first, in a dialog of its own below.)
          <button
            type="button"
            aria-label={`Chat options for ${room.title}`}
            aria-haspopup="menu"
            onClick={openMenu}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--muted) hover:text-(--text)"
          >
            <CaretDown size={18} />
          </button>
        )}
      </div>
      {choosingMute ? (
        <MuteChatDialog
          onClose={() => setChoosingMute(false)}
          onMute={(muteFor) => {
            setChoosingMute(false);
            setState({ muteFor });
          }}
        />
      ) : null}
      {confirmDelete ? (
        <ClearChatDialog
          mode="delete"
          name={room.title}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            clearChat.mutate({ roomId: room.id, deleteChat: true });
            if (selected) void navigate("/chat");
          }}
        />
      ) : null}
    </li>
  );
}

function formatPersonSubline(
  username: string | null | undefined,
  roleLabel: string,
): string {
  return [username ? `@${username}` : null, roleLabel]
    .filter(Boolean)
    .join(" · ");
}

function formatPersonTooltip(
  name: string,
  username: string | null | undefined,
): string {
  return username ? `${name} (@${username})` : name;
}

/** WhatsApp's "New chat": only people you are allowed to message. */
function NewChatPanel({
  onBack,
  onStartDirect,
  onNewGroup,
}: {
  onBack: () => void;
  onStartDirect: (person: DraftChatPerson) => void;
  onNewGroup: () => void;
}) {
  const canManageChat = useCapabilities().can("chat.manage");
  const [search, setSearch] = useState("");
  const assistant = useAssistantInfo();
  const assistantUserId = assistant.data?.assistant?.userId ?? null;
  // One search per pause in typing, not per key.
  const term = useDebounce(search.trim(), 250);
  const candidates = useChatCandidates(term, true);
  const person = (
    p: {
      id: string;
      name: string;
      avatarUrl: string | null;
      username?: string | null;
    },
    roleLabel: string,
  ) => {
    const note = formatPersonSubline(p.username, roleLabel);
    return (
      <li key={p.id}>
        <button
          type="button"
          onClick={() =>
            onStartDirect({ id: p.id, name: p.name, avatarUrl: p.avatarUrl })
          }
          title={formatPersonTooltip(p.name, p.username)}
          className="flex h-16 w-full cursor-pointer items-center gap-3 rounded-xl border-0 bg-transparent px-3 text-left text-(--text) hover:bg-(--chat-hover)"
        >
          <ChatAvatar
            name={p.name}
            url={p.avatarUrl}
            assistant={p.id === assistantUserId}
          />
          <span className="min-w-0">
            <span className="block truncate text-[0.98rem]">{p.name}</span>
            <span className="block truncate text-[0.8rem] text-(--muted)">
              {note}
            </span>
          </span>
        </button>
      </li>
    );
  };
  const heading = (text: string) => (
    <h3 className="m-0 px-4 pt-4 pb-1.5 text-[0.82rem] font-semibold text-(--accent-ink)">
      {text}
    </h3>
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ListPanelHeader title="New chat" onBack={onBack} />
      <SearchBox
        autoFocus
        value={search}
        onChange={setSearch}
        label="Search name"
        placeholder="Search name"
        onEscape={onBack}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {canManageChat ? (
          <button
            type="button"
            onClick={onNewGroup}
            className="flex h-16 w-full cursor-pointer items-center gap-3 rounded-xl border-0 bg-transparent px-3 text-left text-[0.98rem] text-(--text) hover:bg-(--chat-hover)"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-(--accent) text-(--on-accent)">
              <UsersThree size={22} aria-hidden="true" />
            </span>
            New group
          </button>
        ) : null}
        {candidates.isLoading ? <ChatListSkeleton /> : null}
        {search.trim().length >= 2 && candidates.data ? (
          candidates.data.results.length > 0 ? (
            <>
              {heading("People")}
              <ul className="m-0 list-none p-0">
                {candidates.data.results.map((p) =>
                  person(p, teamBadge(p.role, p.title) ?? "Learner"),
                )}
              </ul>
            </>
          ) : null
        ) : (
          <p className="m-0 px-4 pt-1 pb-2 text-[0.8rem] text-(--muted)">
            Type a name, @username, mobile number or email to find anyone you
            can message.
          </p>
        )}
        {candidates.data && candidates.data.staff.length > 0 ? (
          <>
            {heading("Teachers of your courses")}
            <ul className="m-0 list-none p-0">
              {candidates.data.staff.map((p) =>
                person(p, teamBadge(p.role, p.title) ?? "Instructor"),
              )}
            </ul>
          </>
        ) : null}
        {candidates.data?.courses.map((course) => (
          <section key={course.courseId}>
            {heading(`Classmates · ${course.title}`)}
            {course.directAllowed ? (
              course.people.length > 0 ? (
                <ul className="m-0 list-none p-0">
                  {course.people.map((p) => person(p, "Learner"))}
                </ul>
              ) : (
                <p className="m-0 px-4 py-2 text-[0.84rem] text-(--muted)">
                  Nobody from this course has opened its group yet.
                </p>
              )
            ) : (
              <p className="m-0 px-4 py-2 text-[0.84rem] text-(--muted)">
                The instructor hasn’t turned on private chats between learners
                in this course.
              </p>
            )}
          </section>
        ))}
        {candidates.data &&
        candidates.data.results.length === 0 &&
        candidates.data.staff.length === 0 &&
        candidates.data.courses.every((c) => c.people.length === 0) ? (
          <p className="m-0 px-8 py-10 text-center text-[0.88rem] text-(--muted)">
            {search.trim()
              ? `Nobody called “${search.trim()}” you can message.`
              : "There’s nobody you can message yet. Join a course to chat with its teachers and classmates."}
          </p>
        ) : null}
      </div>
    </div>
  );
}

type GroupPerson = { id: string; name: string; avatarUrl: string | null };

/** WhatsApp's "New group": pick people, then name the group. */
function NewGroupPanel({
  onBack,
  onCreated,
}: {
  onBack: () => void;
  onCreated: (roomId: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<GroupPerson[]>([]);
  const [naming, setNaming] = useState(false);
  const [title, setTitle] = useState("");
  const create = useCreateTeamRoom();
  const term = useDebounce(search.trim(), 250);
  const candidates = useChatCandidates(term, true);
  const people: Array<GroupPerson & { note: string }> = [
    ...(term.length >= 2 ? (candidates.data?.results ?? []) : []),
    ...(candidates.data?.staff ?? []),
  ]
    // A teacher can be in both lists; show each person once.
    .filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i)
    .map((p) => ({
      id: p.id,
      name: p.name,
      avatarUrl: p.avatarUrl,
      note: formatPersonSubline(
        p.username,
        teamBadge(p.role, p.title) ?? "Learner",
      ),
    }));
  const toggle = (p: GroupPerson) =>
    setPicked((list) =>
      list.some((x) => x.id === p.id)
        ? list.filter((x) => x.id !== p.id)
        : [...list, { id: p.id, name: p.name, avatarUrl: p.avatarUrl }],
    );
  const submit = () => {
    if (!title.trim() || create.isPending) return;
    create.mutate(
      { title: title.trim(), memberIds: picked.map((p) => p.id) },
      { onSuccess: ({ room }) => onCreated(room.id) },
    );
  };

  if (naming) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ListPanelHeader title="New group" onBack={() => setNaming(false)} />
        <form
          className="flex flex-col gap-3 px-4 pb-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <label className="flex flex-col gap-1.5 text-[0.82rem] font-semibold text-(--accent-ink)">
            Group name
            <input
              autoFocus
              value={title}
              maxLength={CHAT_TEAM_ROOM_TITLE_MAX}
              onChange={(event) => setTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setNaming(false);
              }}
              placeholder="Group name"
              className="h-11 rounded-xl border-0 bg-(--chat-input) px-4 text-[0.95rem] font-normal text-(--text) outline-none placeholder:text-(--muted) focus-visible:outline-2 focus-visible:outline-(--accent) supports-[-webkit-touch-callout:none]:text-base"
            />
          </label>
          <p className="m-0 text-[0.8rem] text-(--muted)">
            {picked.length} {picked.length === 1 ? "person" : "people"} will be
            added.
          </p>
          {create.isError ? (
            <p role="alert" className="m-0 text-sm text-rose-500">
              {getApiError(create.error).message}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={!title.trim() || create.isPending}
            className="h-10 cursor-pointer self-end rounded-full border-0 bg-(--accent) px-5 text-[0.9rem] font-semibold text-(--on-accent) hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-50"
          >
            {create.isPending ? "Creating…" : "Create"}
          </button>
        </form>
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ListPanelHeader title="Add people" onBack={onBack}>
        <button
          type="button"
          disabled={picked.length === 0}
          onClick={() => setNaming(true)}
          className="h-9 cursor-pointer rounded-full border-0 bg-(--accent) px-4 text-[0.85rem] font-semibold text-(--on-accent) hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-50"
        >
          Next
        </button>
      </ListPanelHeader>
      {picked.length > 0 ? (
        <ul className="m-0 flex max-h-28 shrink-0 list-none flex-wrap gap-1.5 overflow-y-auto px-3 pb-2">
          {picked.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => toggle(p)}
                aria-label={`Remove ${p.name}`}
                className="flex h-8 max-w-48 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-(--chat-input) pr-2 pl-3 text-[0.82rem] text-(--text) hover:bg-(--chat-hover)"
              >
                <span className="truncate">{p.name}</span>
                <X size={14} className="shrink-0" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <SearchBox
        autoFocus
        value={search}
        onChange={setSearch}
        label="Search name"
        placeholder="Search name"
        onEscape={onBack}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {candidates.isLoading ? <ChatListSkeleton /> : null}
        <ul className="m-0 list-none p-0">
          {people.map((p) => {
            const on = picked.some((x) => x.id === p.id);
            return (
              <li key={p.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(p)}
                  className="flex h-16 w-full cursor-pointer items-center gap-3 rounded-xl border-0 bg-transparent px-3 text-left text-(--text) hover:bg-(--chat-hover)"
                >
                  <ChatAvatar name={p.name} url={p.avatarUrl} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.98rem]">
                      {p.name}
                    </span>
                    <span className="block truncate text-[0.8rem] text-(--muted)">
                      {p.note}
                    </span>
                  </span>
                  {on ? (
                    <Check
                      size={20}
                      weight="bold"
                      className="shrink-0 text-(--accent)"
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
        {candidates.data && people.length === 0 ? (
          <p className="m-0 px-4 pt-1 pb-2 text-[0.8rem] text-(--muted)">
            Type a name, @username, mobile number or email to find people.
          </p>
        ) : null}
      </div>
    </div>
  );
}
function StarredPanel({
  onBack,
  onOpen,
}: {
  onBack: () => void;
  onOpen: (roomId: string, seq: number) => void;
}) {
  const stars = useStarredMessages(true);
  const messages = useMemo(() => stars.data?.messages ?? [], [stars.data]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ListPanelHeader title="Starred messages" onBack={onBack} />
      <ul className="m-0 flex min-h-0 flex-1 list-none flex-col gap-0.5 overflow-y-auto px-2 pb-4">
        {stars.isLoading ? <ChatListSkeleton /> : null}
        {messages.map((message) => (
          <li key={message.id}>
            <button
              type="button"
              onClick={() => onOpen(message.roomId, message.seq)}
              className="flex w-full cursor-pointer flex-col gap-1 rounded-xl border-0 bg-transparent px-4 py-3 text-left text-(--text) hover:bg-(--chat-hover)"
            >
              <span className="flex items-center gap-2 text-[0.78rem] text-(--muted)">
                <span className="min-w-0 flex-1 truncate">
                  {message.sender?.name ?? "Someone"} · {message.roomTitle}
                </span>
                <span>{messageTime(message.createdAt)}</span>
              </span>
              <span className="line-clamp-3 text-[0.9rem]">
                {message.body || "Media"}
              </span>
            </button>
          </li>
        ))}
        {stars.data && messages.length === 0 ? (
          <li className="px-8 py-12 text-center">
            <Star
              size={40}
              className="mx-auto text-(--muted)"
              aria-hidden="true"
            />
            <p className="m-0 mt-3 text-[0.88rem] text-(--muted)">
              Star a message from its menu to find it here later.
            </p>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
