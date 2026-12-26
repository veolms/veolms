import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  LiveLocks,
  LiveModerateRequest,
  LiveRoomStatus,
  LiveStreamMode,
} from "@veolms/contracts";
import { ArmchairIcon as Armchair } from "@phosphor-icons/react/Armchair";
import { ArrowDownIcon as ArrowDown } from "@phosphor-icons/react/ArrowDown";
import { BroadcastIcon as Broadcast } from "@phosphor-icons/react/Broadcast";
import { ChatCircleTextIcon as ChatCircleText } from "@phosphor-icons/react/ChatCircleText";
import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { FilmStripIcon as FilmStrip } from "@phosphor-icons/react/FilmStrip";
import { HandPalmIcon as HandPalm } from "@phosphor-icons/react/HandPalm";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { MicrophoneIcon as Microphone } from "@phosphor-icons/react/Microphone";
import { MonitorArrowUpIcon as MonitorArrowUp } from "@phosphor-icons/react/MonitorArrowUp";
import { MicrophoneSlashIcon as MicrophoneSlash } from "@phosphor-icons/react/MicrophoneSlash";
import { PaperPlaneRightIcon as PaperPlaneRight } from "@phosphor-icons/react/PaperPlaneRight";
import { PowerIcon as Power } from "@phosphor-icons/react/Power";
import { PushPinIcon as PushPin } from "@phosphor-icons/react/PushPin";
import { ShieldCheckIcon as ShieldCheck } from "@phosphor-icons/react/ShieldCheck";
import { SmileyIcon as Smiley } from "@phosphor-icons/react/Smiley";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { VideoCameraSlashIcon as VideoCameraSlash } from "@phosphor-icons/react/VideoCameraSlash";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { XIcon as X } from "@phosphor-icons/react/X";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../components/ui/popover";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { liveClassService } from "../services/workshops";
import {
  LIVE_CHAT_MAX_LENGTH,
  LIVE_REACTIONS,
  type LiveReaction,
} from "./liveMessages";
import {
  participantInfo,
  type LiveChatMessage,
  type LiveRoomController,
} from "./liveRoomController";
import type { LivePanel } from "./LiveControlBar";
import { orderParticipants } from "./LiveStage";
import { LiveInitials, VoiceBars } from "./LiveTile";

const focusRing =
  "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";

const iconButton = `relative tap-area inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text) ${focusRing}`;

/** The host's view of the room (counts, seats, stream), shared by panels. */
export function useLiveStatus(
  workshopId: string,
  sessionId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["live", "status", sessionId],
    queryFn: () => liveClassService.status(workshopId, sessionId),
    enabled,
    staleTime: 5_000,
    refetchInterval: 10_000,
  });
}

// ---------------------------------------------------------------------------
// The side panel: tabs for People, Chat and Host, resizable on a computer.
// ---------------------------------------------------------------------------

const WIDTH_KEY = "veo-live-panel-width";
const WIDTH_MIN = 300;
const WIDTH_MAX = 560;
const WIDTH_DEFAULT = 360;
/** Let go narrower than this, the panel closes (as Discussions'). */
const WIDTH_SNAP = WIDTH_MIN / 2;

const clampWidth = (value: number) =>
  Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, Math.round(value)));

function readWidth(): number {
  try {
    const stored = Number(window.localStorage.getItem(WIDTH_KEY));
    return stored > 0 ? clampWidth(stored) : WIDTH_DEFAULT;
  } catch {
    return WIDTH_DEFAULT;
  }
}

/**
 * The panel beside the stage on a computer, resized from the gutter on its
 * left as Discussions' panel is: drag (narrower than half its minimum and
 * it closes), arrow keys, double-click to close. The width is remembered.
 * A drag writes the width straight onto the panel, so the call does not
 * re-render on every pointer move.
 */
export function LiveSideRail({
  onClose,
  children,
}: {
  onClose: () => void;
  children: ReactNode;
}) {
  const [width, setWidth] = useState(readWidth);
  const [resizing, setResizing] = useState(false);
  const railRef = useRef<HTMLElement>(null);
  const dragRef = useRef<{ x: number; width: number; raw: number } | null>(
    null,
  );

  const settle = (next: number) => {
    const value = clampWidth(next);
    setWidth(value);
    try {
      window.localStorage.setItem(WIDTH_KEY, String(value));
    } catch {
      // Not remembered; the panel keeps it for now.
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, width, raw: width };
    setResizing(true);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const rail = railRef.current;
    if (!drag || !rail) return;
    drag.raw = drag.width + (drag.x - event.clientX);
    rail.style.width = `${clampWidth(drag.raw)}px`;
    rail.style.opacity = drag.raw < WIDTH_SNAP ? "0.55" : "";
  };
  const onPointerUp = () => {
    const drag = dragRef.current;
    const rail = railRef.current;
    dragRef.current = null;
    setResizing(false);
    if (!drag || !rail) return;
    rail.style.removeProperty("width");
    rail.style.removeProperty("opacity");
    if (drag.raw < WIDTH_SNAP) onClose();
    else settle(drag.raw);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 64 : 16;
    if (event.key === "ArrowLeft") settle(width + step);
    else if (event.key === "ArrowRight") settle(width - step);
    else if (event.key === "Home") settle(WIDTH_MAX);
    else if (event.key === "End") settle(WIDTH_MIN);
    else if (event.key === "Enter") onClose();
    else return;
    event.preventDefault();
  };

  return (
    <aside
      ref={railRef}
      style={{ width }}
      className={`relative flex shrink-0 ${resizing ? "select-none" : "transition-[width] duration-200 ease-out motion-reduce:transition-none"}`}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        aria-valuemin={WIDTH_MIN}
        aria-valuemax={WIDTH_MAX}
        aria-valuenow={width}
        title="Drag to resize · double-click to close"
        tabIndex={0}
        data-resizing={resizing ? "" : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onClose}
        onKeyDown={onKeyDown}
        className={`group/rail absolute inset-y-0 -left-4 z-10 flex w-4 cursor-col-resize touch-none items-center justify-center ${focusRing}`}
      >
        <span
          aria-hidden
          className="pointer-events-none block h-16 w-1 rounded-full bg-[color-mix(in_srgb,var(--accent)_54%,var(--border))] opacity-0 transition-[height,opacity,background-color] duration-150 group-hover/rail:opacity-60 group-focus-visible/rail:opacity-60 group-data-resizing/rail:h-20 group-data-resizing/rail:bg-(--accent) group-data-resizing/rail:opacity-100"
        />
      </div>
      <div className="min-w-0 flex-1 overflow-hidden rounded-2xl bg-(--surface) shadow-[0_1px_0_rgb(255_255_255/0.04)_inset,0_10px_30px_rgb(0_0_0/0.18)] ring-1 ring-(--border)">
        {children}
      </div>
    </aside>
  );
}

/**
 * The panel's frame: People, Chat and (for hosts) Host as tabs along the
 * top, each with its count, and the open one's content under them.
 */
export function LivePanelFrame({
  controller,
  panel,
  onPanel,
  onClose,
  children,
}: {
  controller: LiveRoomController;
  panel: LivePanel;
  onPanel: (panel: LivePanel) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const onCall = controller.seat === "live";
  const people = controller.remotes.length + (onCall ? 1 : 0);
  const waiting = controller.isHost ? controller.asks.size : 0;
  const tabs: {
    id: LivePanel;
    label: string;
    icon: ReactNode;
    badge: ReactNode;
  }[] = [
    ...(onCall || controller.isHost
      ? [
          {
            id: "people" as const,
            label: "People",
            icon: <Users size={18} weight="bold" />,
            badge: waiting ? (
              <span className="rounded-full bg-amber-400 px-1.5 text-[11px] leading-4.5 font-semibold text-[#202124]">
                {waiting}
              </span>
            ) : (
              <span className="text-[12px] text-(--muted) tabular-nums">
                {people}
              </span>
            ),
          },
        ]
      : []),
    {
      id: "chat",
      label: "Chat",
      icon: <ChatCircleText size={18} weight="bold" />,
      badge:
        controller.unreadChat > 0 && panel !== "chat" ? (
          <span className="rounded-full bg-(--accent) px-1.5 text-[11px] leading-4.5 font-semibold text-(--on-accent)">
            {controller.unreadChat > 99 ? "99+" : controller.unreadChat}
          </span>
        ) : null,
    },
    ...(controller.isHost
      ? [
          {
            id: "host" as const,
            label: "Host",
            icon: <ShieldCheck size={18} weight="bold" />,
            badge: null,
          },
        ]
      : []),
  ];
  return (
    <div className="flex h-full min-h-0 flex-col bg-(--surface) text-(--text)">
      <div className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
        <div
          role="tablist"
          aria-label="Class panels"
          className="@container flex min-w-0 flex-1 items-center gap-0.5 rounded-full bg-(--surface-strong) p-1"
        >
          {tabs.map((tab) => {
            const selected = tab.id === panel;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onPanel(tab.id)}
                className={`inline-flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2 text-[13px] font-semibold transition-colors ${focusRing} ${
                  selected
                    ? "bg-(--surface) text-(--text) shadow-[0_1px_3px_rgb(0_0_0/0.18)]"
                    : "text-(--muted) hover:text-(--text)"
                }`}
              >
                {/* Icons only where the tabs have room for them. */}
                <span className="hidden @min-[330px]:inline-flex">
                  {tab.icon}
                </span>
                <span className="truncate">{tab.label}</span>
                {tab.badge}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          aria-label="Close panel"
          title="Close"
          onClick={onClose}
          className={iconButton}
        >
          <X size={18} weight="bold" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

function SectionTitle({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex h-8 items-center justify-between gap-2 px-2 pt-2">
      <h3 className="m-0 text-[12px] font-semibold text-(--muted)">
        {children}
      </h3>
      {action}
    </div>
  );
}

const textAction = `inline-flex h-7 cursor-pointer items-center rounded-full px-2.5 text-[12px] font-semibold text-(--accent-ink,var(--accent)) transition-colors hover:bg-(--accent)/10 ${focusRing}`;

/** A pill button over the people list (Mute all, Cameras off). */
const pillAction = `inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-(--surface-strong) px-3 text-[12.5px] font-semibold text-(--text) ring-1 ring-(--border) transition-colors ring-inset hover:bg-(--hover) ${focusRing}`;

/**
 * Someone's mic or camera in the people list: your own switches it, a
 * host's on a learner turns it off (or asks them to turn it on), and for
 * everyone else it only shows the state. Off is red, as on the tiles.
 */
function DeviceButton({
  kind,
  on,
  name,
  isSelf,
  speakingLevel = null,
  onClick,
}: {
  kind: "microphone" | "camera";
  on: boolean;
  name: string;
  isSelf: boolean;
  /** Their voice level while they talk: shows the moving bars. */
  speakingLevel?: number | null;
  onClick?: () => void;
}) {
  const state = on
    ? kind === "microphone"
      ? "Microphone on"
      : "Camera on"
    : kind === "microphone"
      ? "Microphone off"
      : "Camera off";
  const action = isSelf
    ? on
      ? `Turn off your ${kind}`
      : `Turn on your ${kind}`
    : on
      ? kind === "microphone"
        ? `Mute ${name}`
        : `Turn off ${name}'s camera`
      : kind === "microphone"
        ? `Ask ${name} to unmute`
        : `Ask ${name} to turn on their camera`;
  const icon =
    speakingLevel !== null ? (
      <VoiceBars level={speakingLevel} />
    ) : kind === "microphone" ? (
      on ? (
        <Microphone size={18} />
      ) : (
        <MicrophoneSlash size={18} />
      )
    ) : on ? (
      <VideoCamera size={18} />
    ) : (
      <VideoCameraSlash size={18} />
    );
  const tone = on ? "text-(--muted)" : "text-rose-500";
  if (!onClick) {
    return (
      <span
        role="img"
        aria-label={state}
        title={state}
        className={`inline-flex size-8 shrink-0 items-center justify-center ${tone}`}
      >
        {icon}
      </span>
    );
  }
  return (
    <button
      type="button"
      aria-label={action}
      title={action}
      onClick={onClick}
      className={`${iconButton} ${on ? "" : "text-rose-500 hover:text-rose-500"}`}
    >
      {icon}
    </button>
  );
}

function RoleChip({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 rounded-md bg-(--accent)/12 px-1.5 text-[11px] leading-4.5 font-semibold text-(--accent-ink,var(--accent))">
      {children}
    </span>
  );
}

function PersonRow({
  name,
  colourKey,
  avatar = null,
  speaking = false,
  chips,
  children,
}: {
  name: string;
  colourKey: string;
  avatar?: string | null;
  speaking?: boolean;
  chips?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="group flex min-h-12 items-center gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-(--hover)">
      <LiveInitials
        name={name}
        colourKey={colourKey}
        src={avatar}
        pixels={40}
        className={`size-9 text-[13px] ring-offset-2 ring-offset-(--surface) transition-shadow ${speaking ? "ring-2 ring-(--accent)" : ""}`}
      />
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="truncate text-sm font-medium">{name}</span>
        {chips}
      </div>
      <div className="flex shrink-0 items-center gap-1">{children}</div>
    </li>
  );
}

/**
 * Everyone on the call, findable by name; above them anyone waiting to be
 * let in and raised hands in the order they went up.
 */
export function LivePeoplePanel({
  controller,
  watching,
  pinned,
  onPin,
  onSendToWatching,
  onRemove,
  onAdmit,
  onDeny,
  onModerate,
  onAskToTurnOn,
}: {
  controller: LiveRoomController;
  /** People watching the stream (hosts only); null while unknown. */
  watching: number | null;
  pinned: string | null;
  onPin: (identity: string | null) => void;
  onSendToWatching: (userId: string, name: string) => void;
  onRemove: (userId: string, name: string) => void;
  onAdmit: (userId: string, name: string) => void;
  onDeny: (userId: string) => void;
  /** Host: turn off one person's mic or camera, or every learner's. */
  onModerate: (
    action: LiveModerateRequest["action"],
    target?: { userId: string; name: string },
  ) => void;
  /** Host: ask one person, or every learner, to turn theirs on. */
  onAskToTurnOn: (what: "microphone" | "camera", userId?: string) => void;
}) {
  const [query, setQuery] = useState("");
  const people = orderParticipants(controller);
  const hands = [...controller.hands.values()].sort((a, b) => a.at - b.at);
  const asks = [...controller.asks.values()].sort((a, b) => a.at - b.at);
  const local = controller.room.localParticipant;
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? people.filter((participant) =>
        (participant.name || "Guest").toLowerCase().includes(needle),
      )
    : people;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-3 pb-2">
        <label className="flex h-10 items-center gap-2 rounded-full bg-(--surface-strong) px-3.5 text-(--muted) focus-within:ring-2 focus-within:ring-(--accent)">
          <MagnifyingGlass size={16} weight="bold" aria-hidden />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search people"
            aria-label="Search people"
            className="min-w-0 flex-1 bg-transparent text-sm text-(--text) outline-none placeholder:text-(--muted)"
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
              className="cursor-pointer text-(--muted) hover:text-(--text)"
            >
              <X size={14} weight="bold" />
            </button>
          ) : null}
        </label>
        {controller.isHost ? (
          <div className="mt-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onModerate("mute")}
              className={pillAction}
            >
              <MicrophoneSlash size={15} weight="bold" />
              Mute all
            </button>
            <button
              type="button"
              onClick={() => onModerate("camera-off")}
              className={pillAction}
            >
              <VideoCameraSlash size={15} weight="bold" />
              Cameras off
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="More for everyone"
                title="More for everyone"
                className={`${pillAction} px-2`}
              >
                <DotsThreeVertical size={16} weight="bold" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => onAskToTurnOn("microphone")}>
                  <Microphone />
                  Ask everyone to unmute
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onAskToTurnOn("camera")}>
                  <VideoCamera />
                  Ask everyone to turn on cameras
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {controller.isHost && asks.length > 0 ? (
          <section className="mb-2 rounded-2xl bg-amber-400/10 p-1 ring-1 ring-amber-400/25">
            <SectionTitle
              action={
                asks.length > 1 ? (
                  <button
                    type="button"
                    className={textAction}
                    onClick={() => {
                      for (const ask of asks) onAdmit(ask.userId, ask.name);
                    }}
                  >
                    Admit all
                  </button>
                ) : null
              }
            >
              Waiting to join · {asks.length}
            </SectionTitle>
            <ul className="m-0 list-none p-0">
              {asks.map((ask) => (
                <PersonRow
                  key={ask.userId}
                  name={ask.name}
                  colourKey={ask.userId}
                  avatar={controller.avatarOf(ask.userId)}
                >
                  <button
                    type="button"
                    aria-label={`Deny ${ask.name}`}
                    title="Deny"
                    onClick={() => onDeny(ask.userId)}
                    className={`${iconButton} size-9 bg-(--surface-strong)`}
                  >
                    <X size={16} weight="bold" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Admit ${ask.name}`}
                    title="Admit"
                    onClick={() => onAdmit(ask.userId, ask.name)}
                    className={`inline-flex size-9 cursor-pointer items-center justify-center rounded-full bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover) ${focusRing}`}
                  >
                    <Check size={16} weight="bold" />
                  </button>
                </PersonRow>
              ))}
            </ul>
          </section>
        ) : null}

        {hands.length > 0 ? (
          <section className="mb-1">
            <SectionTitle
              action={
                controller.isHost && hands.length > 1 ? (
                  <button
                    type="button"
                    className={textAction}
                    onClick={() => void controller.lowerAllHands()}
                  >
                    Lower all
                  </button>
                ) : null
              }
            >
              Raised hands · {hands.length}
            </SectionTitle>
            <ul className="m-0 list-none p-0">
              {hands.map((hand, index) => (
                <PersonRow
                  key={hand.userId}
                  name={hand.name}
                  colourKey={hand.userId}
                  avatar={controller.avatarOf(hand.userId)}
                  chips={
                    hand.userId === controller.self.userId ? (
                      <RoleChip>You</RoleChip>
                    ) : null
                  }
                >
                  <span className="inline-flex h-7 items-center gap-1 rounded-full bg-(--accent)/12 px-2 text-[12px] font-semibold text-(--accent-ink,var(--accent))">
                    <HandPalm size={14} weight="fill" />
                    {index + 1}
                  </span>
                  {controller.isHost ||
                  hand.userId === controller.self.userId ? (
                    <button
                      type="button"
                      className={textAction}
                      onClick={() =>
                        hand.userId === controller.self.userId
                          ? void controller.setHand(false)
                          : void controller.lowerHand(hand.userId)
                      }
                    >
                      Lower
                    </button>
                  ) : null}
                </PersonRow>
              ))}
            </ul>
          </section>
        ) : null}

        <SectionTitle>
          {needle
            ? `Matches · ${shown.length}`
            : `On the call · ${people.length}`}
        </SectionTitle>
        {shown.length === 0 ? (
          <p className="m-0 px-2 py-6 text-center text-sm text-(--muted)">
            {needle ? "No one by that name" : "No one on the call yet"}
          </p>
        ) : (
          <ul className="m-0 list-none p-0">
            {shown.map((participant) => {
              const info = participantInfo(participant);
              const name = participant.name || "Guest";
              const isSelf = participant === local;
              // Your own row shows what you pressed at once.
              const micOn = isSelf
                ? controller.micOn
                : participant.isMicrophoneEnabled;
              const camOn = isSelf
                ? controller.camOn
                : participant.isCameraEnabled;
              const speaking = participant.isSpeaking && micOn;
              const canModerate =
                controller.isHost && !isSelf && info.role === "participant";
              const manage = canModerate;
              const isPinned = pinned === participant.identity;
              const target = { userId: info.userId, name };
              const micBlocked = controller.micBlocked.has(info.userId);
              return (
                <PersonRow
                  key={participant.identity}
                  name={name}
                  colourKey={info.userId}
                  avatar={info.avatar}
                  speaking={speaking}
                  chips={
                    <>
                      {isSelf ? <RoleChip>You</RoleChip> : null}
                      {info.role === "host" ? (
                        <RoleChip>Host</RoleChip>
                      ) : info.role === "cohost" ? (
                        <RoleChip>Co-host</RoleChip>
                      ) : null}
                      {isPinned ? (
                        <PushPin
                          size={13}
                          weight="fill"
                          className="shrink-0 text-(--accent-ink,var(--accent))"
                          aria-label="Pinned"
                        />
                      ) : null}
                    </>
                  }
                >
                  <DeviceButton
                    kind="camera"
                    on={camOn}
                    name={name}
                    isSelf={isSelf}
                    onClick={
                      isSelf
                        ? () => void controller.toggleCamera()
                        : canModerate
                          ? camOn
                            ? () => onModerate("camera-off", target)
                            : () => onAskToTurnOn("camera", info.userId)
                          : undefined
                    }
                  />
                  <DeviceButton
                    kind="microphone"
                    on={micOn}
                    name={name}
                    isSelf={isSelf}
                    speakingLevel={speaking ? participant.audioLevel : null}
                    onClick={
                      isSelf
                        ? () => void controller.toggleMicrophone()
                        : canModerate
                          ? micOn
                            ? () => onModerate("mute", target)
                            : () => onAskToTurnOn("microphone", info.userId)
                          : undefined
                    }
                  />
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      aria-label={`More options for ${name}`}
                      title="More options"
                      className={`${iconButton} opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 data-popup-open:opacity-100 [@media(hover:none)]:opacity-100`}
                    >
                      <DotsThreeVertical size={18} weight="bold" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onClick={() =>
                          onPin(isPinned ? null : participant.identity)
                        }
                      >
                        <PushPin />
                        {isPinned ? "Unpin" : "Pin to the screen"}
                      </DropdownMenuItem>
                      {manage ? (
                        <>
                          {micOn ? (
                            <DropdownMenuItem
                              onClick={() => onModerate("mute", target)}
                            >
                              <MicrophoneSlash />
                              Mute
                            </DropdownMenuItem>
                          ) : micBlocked ? null : (
                            <DropdownMenuItem
                              onClick={() =>
                                onAskToTurnOn("microphone", info.userId)
                              }
                            >
                              <Microphone />
                              Ask to unmute
                            </DropdownMenuItem>
                          )}
                          {micBlocked ? (
                            <DropdownMenuItem
                              onClick={() => onModerate("allow-mic", target)}
                            >
                              <Microphone />
                              Allow microphone again
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem
                              onClick={() => onModerate("block-mic", target)}
                            >
                              <MicrophoneSlash />
                              Mute for the whole meeting
                            </DropdownMenuItem>
                          )}
                          {camOn ? (
                            <DropdownMenuItem
                              onClick={() => onModerate("camera-off", target)}
                            >
                              <VideoCameraSlash />
                              Turn off camera
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem
                              onClick={() =>
                                onAskToTurnOn("camera", info.userId)
                              }
                            >
                              <VideoCamera />
                              Ask to turn on camera
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem
                            onClick={() => onSendToWatching(info.userId, name)}
                          >
                            <Eye />
                            Move to watching
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="text-rose-500"
                            onClick={() => onRemove(info.userId, name)}
                          >
                            <X />
                            Remove from the class
                          </DropdownMenuItem>
                        </>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </PersonRow>
              );
            })}
          </ul>
        )}
      </div>
      {controller.isHost && watching !== null ? (
        <p className="m-0 flex shrink-0 items-center gap-2 border-t border-(--border) px-5 py-3 text-[13px] text-(--muted)">
          <Eye size={16} weight="bold" />
          {watching === 1
            ? "1 watching the stream"
            : `${watching} watching the stream`}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

function timeOf(at: number): string {
  return new Date(at).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * A message of one to three emojis and nothing else: shown large with no
 * bubble, as WhatsApp and Meet do.
 */
const JUMBO_EMOJI =
  /^(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*\s*){1,3}$/u;

const LINK = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/giu;

/** The message's words, with web addresses as links. */
function MessageText({ text, mine }: { text: string; mine: boolean }) {
  const parts = text.split(LINK);
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <a
            key={index}
            href={part}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className={`break-all underline underline-offset-2 ${mine ? "text-(--on-accent)" : "text-(--accent-ink,var(--accent))"}`}
          >
            {part}
          </a>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

/** Groups messages from one person sent within three minutes. */
const GROUP_MS = 3 * 60_000;

function ReactionPicker({
  onPick,
  label,
  className = "",
}: {
  onPick: (emoji: LiveReaction) => void;
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={label}
        title={label}
        className={`${iconButton} size-7 ${className}`}
      >
        <Smiley size={16} weight="bold" />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        sideOffset={6}
        className="w-auto rounded-full p-1"
      >
        <div className="flex items-center gap-0.5">
          {LIVE_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={`React ${emoji}`}
              onClick={() => {
                onPick(emoji);
                setOpen(false);
              }}
              className="inline-flex size-10 cursor-pointer items-center justify-center rounded-full leading-none transition-transform duration-150 ease-[cubic-bezier(0.34,1.56,0.64,1)] hover:scale-125 hover:bg-(--hover)"
            >
              <span aria-hidden="true" className="leading-none text-[24px]">
                {emoji}
              </span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ChatMessage({
  controller,
  message,
  first,
}: {
  controller: LiveRoomController;
  message: LiveChatMessage;
  /** First of a group: shows the name and time. */
  first: boolean;
}) {
  const mine = message.mine;
  // On a touch screen there is no hover: tapping a message shows the
  // reactions under it instead of a smiley beside every message.
  const [picking, setPicking] = useState(false);
  const bubbleTone = mine
    ? `bg-(--accent) text-(--on-accent) ${first ? "rounded-tr-md" : ""}`
    : `bg-(--surface-strong) text-(--text) ${first ? "rounded-tl-md" : ""}`;
  const reactions = Object.entries(message.reactions) as [
    LiveReaction,
    string[],
  ][];
  return (
    <li
      className={`group/msg flex gap-2 ${mine ? "flex-row-reverse" : ""} ${first ? "mt-3" : "mt-0.5"}`}
    >
      {mine ? null : first ? (
        <LiveInitials
          name={message.name}
          colourKey={message.userId}
          src={controller.avatarOf(message.userId)}
          pixels={32}
          className="mt-5 size-7 text-[11px]"
        />
      ) : (
        <span aria-hidden className="w-7 shrink-0" />
      )}
      <div
        className={`flex max-w-[80%] min-w-0 flex-col ${mine ? "items-end" : "items-start"}`}
      >
        {first ? (
          <p className="m-0 mb-1 px-1 text-[12px] text-(--muted)">
            {mine ? null : (
              <span className="mr-1.5 font-semibold text-(--text)">
                {message.name}
              </span>
            )}
            {timeOf(message.at)}
          </p>
        ) : null}
        <div
          className={`flex items-center gap-1 ${mine ? "flex-row-reverse" : ""}`}
        >
          <div
            onClick={(event) => {
              if (
                message.status === "sent" &&
                !(event.target instanceof HTMLAnchorElement) &&
                window.matchMedia("(hover: none)").matches
              ) {
                setPicking((open) => !open);
              }
            }}
            className={`min-w-0 break-words whitespace-pre-wrap ${
              JUMBO_EMOJI.test(message.text.trim())
                ? `px-0.5 text-[40px] leading-tight`
                : `rounded-2xl px-3 py-2 text-sm leading-snug ${bubbleTone}`
            }`}
          >
            <MessageText text={message.text} mine={mine} />
          </div>
          {message.status === "sent" ? (
            <ReactionPicker
              label="React to this message"
              onPick={(emoji) => void controller.reactToChat(message.id, emoji)}
              className="opacity-0 group-hover/msg:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 [@media(hover:none)]:hidden"
            />
          ) : null}
        </div>
        {picking ? (
          <div
            className={`mt-1 flex max-w-full gap-0.5 overflow-x-auto rounded-full bg-(--surface-strong) p-1 ring-1 ring-(--border) ${mine ? "self-end" : ""}`}
          >
            {LIVE_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-label={`React ${emoji}`}
                onClick={() => {
                  setPicking(false);
                  void controller.reactToChat(message.id, emoji);
                }}
                className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full active:scale-110 active:bg-(--hover)"
              >
                <span aria-hidden="true" className="leading-none text-lg">
                  {emoji}
                </span>
              </button>
            ))}
          </div>
        ) : null}
        {reactions.length > 0 ? (
          <div
            className={`mt-1 flex flex-wrap gap-1 ${mine ? "justify-end" : ""}`}
          >
            {reactions.map(([emoji, people]) => {
              const reacted = people.includes(controller.self.userId);
              return (
                <button
                  key={emoji}
                  type="button"
                  aria-pressed={reacted}
                  aria-label={`${emoji} ${people.length}`}
                  onClick={() => void controller.reactToChat(message.id, emoji)}
                  className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-[12px] font-semibold tabular-nums transition-colors ${
                    reacted
                      ? "bg-(--accent)/15 text-(--accent-ink,var(--accent)) ring-1 ring-(--accent)/50"
                      : "bg-(--surface-strong) text-(--muted) ring-1 ring-(--border) hover:text-(--text)"
                  }`}
                >
                  <span className="text-[17px] leading-none">{emoji}</span>
                  {people.length}
                </button>
              );
            })}
          </div>
        ) : null}
        {mine && message.status === "sending" ? (
          <span className="mt-0.5 inline-flex items-center gap-1 px-1 text-[11px] text-(--muted)">
            <Clock size={11} weight="bold" />
            Sending
          </span>
        ) : null}
        {mine && message.status === "failed" ? (
          <button
            type="button"
            onClick={() => void controller.retryChat(message.id)}
            className="mt-0.5 inline-flex cursor-pointer items-center gap-1 px-1 text-[12px] font-semibold text-rose-500 hover:underline"
          >
            <WarningCircle size={13} weight="fill" />
            Not sent · Retry
          </button>
        ) : null}
      </div>
    </li>
  );
}

/**
 * In-call messages: your own show at once and tick over when the room has
 * them; reactions on any message; links open in a new tab. The list stays
 * where you are when you scroll back, with a button to jump to new ones.
 */
export function LiveChatPanel({
  controller,
}: {
  controller: LiveRoomController;
}) {
  const [draft, setDraft] = useState("");
  const [unseen, setUnseen] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const atBottomRef = useRef(true);
  const seenRef = useRef(controller.chat.length);
  const chat = controller.chat;
  const count = chat.length;
  const lastMine = chat.at(-1)?.mine ?? false;

  useEffect(() => {
    controller.setChatVisible(true);
    return () => controller.setChatVisible(false);
  }, [controller]);

  // New messages: follow them when at the bottom (or when they are mine),
  // else count them on the jump button.
  useLayoutEffect(() => {
    const list = listRef.current;
    const added = count - seenRef.current;
    seenRef.current = count;
    if (!list) return;
    if (atBottomRef.current || lastMine) {
      list.scrollTop = list.scrollHeight;
      setUnseen(0);
    } else if (added > 0) {
      setUnseen((current) => current + added);
    }
  }, [count, lastMine]);

  const onScroll = () => {
    const list = listRef.current;
    if (!list) return;
    atBottomRef.current =
      list.scrollHeight - list.scrollTop - list.clientHeight < 48;
    if (atBottomRef.current) setUnseen(0);
  };
  const jump = () => {
    const list = listRef.current;
    if (list) list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
    setUnseen(0);
  };

  // The box grows with the message, up to five lines.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 128)}px`;
  }, [draft]);

  const send = () => {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    atBottomRef.current = true;
    void controller.sendChat(text);
    boxRef.current?.focus();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    send();
  };
  const left = LIVE_CHAT_MAX_LENGTH - draft.length;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={listRef}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3"
      >
        {count === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-(--accent)/12 text-(--accent-ink,var(--accent)) ring-1 ring-(--accent)/25">
              <ChatsCircle size={26} weight="duotone" />
            </span>
            <p className="m-0 text-sm font-semibold">No messages yet</p>
            <p className="m-0 text-[13px] text-(--muted)">
              Everyone in the class sees what you send here.
            </p>
          </div>
        ) : (
          <ul className="m-0 list-none p-0">
            {chat.map((message, index) => {
              const previous = chat[index - 1];
              const first =
                !previous ||
                previous.userId !== message.userId ||
                message.at - previous.at > GROUP_MS;
              return (
                <ChatMessage
                  key={message.id}
                  controller={controller}
                  message={message}
                  first={first}
                />
              );
            })}
          </ul>
        )}
      </div>
      {unseen > 0 ? (
        <button
          type="button"
          onClick={jump}
          className={`absolute bottom-22 left-1/2 inline-flex h-8 -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-full bg-(--accent) px-3 text-[12px] font-semibold text-(--on-accent) shadow-[0_6px_18px_rgb(0_0_0/0.25)] ${focusRing}`}
        >
          <ArrowDown size={14} weight="bold" />
          {unseen === 1 ? "1 new message" : `${unseen} new messages`}
        </button>
      ) : null}
      {controller.allowed("chat") ? (
        <form onSubmit={submit} className="shrink-0 px-3 pt-1 pb-3">
          <div className="flex items-end gap-1 rounded-3xl bg-(--surface-strong) p-1.5 pl-2 ring-1 ring-(--border) focus-within:ring-2 focus-within:ring-(--accent)">
            <EmojiInsert
              onPick={(emoji) => {
                setDraft((current) =>
                  `${current}${emoji}`.slice(0, LIVE_CHAT_MAX_LENGTH),
                );
                boxRef.current?.focus();
              }}
            />
            <textarea
              ref={boxRef}
              rows={1}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  send();
                }
              }}
              maxLength={LIVE_CHAT_MAX_LENGTH}
              placeholder="Message everyone"
              aria-label="Message everyone"
              className="max-h-32 min-h-9 min-w-0 flex-1 resize-none bg-transparent px-1 py-2 text-sm leading-5 text-(--text) outline-none placeholder:text-(--muted)"
            />
            <button
              type="submit"
              aria-label="Send message"
              title="Send (Enter)"
              disabled={!draft.trim()}
              className={`inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-(--accent) text-(--on-accent) transition-[transform,opacity] hover:bg-(--accent-hover) active:scale-95 disabled:cursor-default disabled:opacity-35 ${focusRing}`}
            >
              <PaperPlaneRight size={17} weight="fill" />
            </button>
          </div>
          {left < 100 ? (
            <p
              className={`m-0 mt-1 px-3 text-right text-[11px] tabular-nums ${left < 20 ? "text-rose-500" : "text-(--muted)"}`}
            >
              {left}
            </p>
          ) : null}
        </form>
      ) : (
        <p className="m-0 mx-3 mb-3 flex shrink-0 items-center justify-center gap-2 rounded-2xl bg-(--surface-strong) px-4 py-3 text-center text-[13px] text-(--muted)">
          <ChatCircleText size={16} weight="bold" />
          The host has turned off chat for learners
        </p>
      )}
    </div>
  );
}

function EmojiInsert({ onPick }: { onPick: (emoji: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label="Add an emoji"
        title="Emoji"
        className={`${iconButton} size-9`}
      >
        <Smiley size={20} />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        className="w-auto rounded-2xl p-1.5"
      >
        <div className="grid grid-cols-5 gap-1">
          {[...LIVE_REACTIONS, "🙌", "🔥", "✅", "❓", "🙏", "💯"].map(
            (emoji) => (
              <button
                key={emoji}
                type="button"
                aria-label={emoji}
                onClick={() => {
                  onPick(emoji);
                  setOpen(false);
                }}
                className="inline-flex size-12 cursor-pointer items-center justify-center rounded-xl leading-none transition-transform hover:scale-110 hover:bg-(--hover)"
              >
                <span aria-hidden="true" className="leading-none text-[28px]">
                  {emoji}
                </span>
              </button>
            ),
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------
// Host
// ---------------------------------------------------------------------------

const CAP_PRESETS = [10, 25, 50, 100, 150, 200] as const;

/** How watchers get the class, as the host picks it. */
const STREAM_MODES: readonly [LiveStreamMode, string, string][] = [
  ["low-delay", "Low delay", "About 6 s behind the call"],
  ["standard", "Standard", "About 20 s behind, costs less"],
];

function Stat({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: number | undefined;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl bg-(--surface-strong) p-3">
      <span className="text-(--muted)">{icon}</span>
      <span className="text-xl leading-none font-semibold tabular-nums">
        {value ?? "–"}
      </span>
      <span className="text-[12px] text-(--muted)">{label}</span>
    </div>
  );
}

/**
 * Host controls: the room at a glance, seats on the call (changed at once,
 * nobody removed), quick actions, and ending the class.
 */
export function LiveHostPanel({
  controller,
  workshopId,
  sessionId,
  meeting,
  onEndForAll,
  onAdmit,
  setNotice,
}: {
  controller: LiveRoomController;
  workshopId: string;
  sessionId: string;
  /** A meeting: no class stream or replay settings, "End meeting". */
  meeting: boolean;
  onEndForAll: () => void;
  onAdmit: (userId: string, name: string) => void;
  setNotice: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const status = useLiveStatus(workshopId, sessionId, true);
  const cap = status.data?.seatCap;
  const caps = [
    ...CAP_PRESETS,
    ...(cap && !(CAP_PRESETS as readonly number[]).includes(cap) ? [cap] : []),
  ].sort((a, b) => a - b);
  const key = ["live", "status", sessionId];

  // The new number shows at once; it goes back if the server says no.
  const changeCap = async (value: number) => {
    if (value === cap) return;
    const before = queryClient.getQueryData<LiveRoomStatus>(key);
    if (before) queryClient.setQueryData(key, { ...before, seatCap: value });
    try {
      await liveClassService.setSeatCap(workshopId, sessionId, value);
      void status.refetch();
    } catch {
      if (before) queryClient.setQueryData(key, before);
      setNotice("Couldn't change the seats. Try again.");
    }
  };

  // A switch flips at once; it goes back if the server says no. Everyone
  // on the call hears of it from the room itself.
  const locks = status.data?.locks;
  const changeLock = async (what: keyof LiveLocks, allowed: boolean) => {
    const before = queryClient.getQueryData<LiveRoomStatus>(key);
    if (!before) return;
    const next = { ...before.locks, [what]: allowed };
    queryClient.setQueryData(key, { ...before, locks: next });
    try {
      await liveClassService.setLocks(workshopId, sessionId, next);
      void status.refetch();
    } catch {
      queryClient.setQueryData(key, before);
      setNotice("Couldn't change that. Try again.");
    }
  };

  // Delay and replay: shown at once, back if the server says no. A new
  // delay restarts the stream; watchers' players pick it up by themselves.
  const changeStream = async (change: {
    mode?: LiveStreamMode;
    record?: boolean;
  }) => {
    const before = queryClient.getQueryData<LiveRoomStatus>(key);
    if (!before) return;
    queryClient.setQueryData(key, {
      ...before,
      ...(change.mode ? { streamMode: change.mode } : {}),
      ...(change.record !== undefined ? { record: change.record } : {}),
    });
    try {
      await liveClassService.setStreamSettings(workshopId, sessionId, change);
      void status.refetch();
    } catch {
      queryClient.setQueryData(key, before);
      setNotice("Couldn't change the stream. Try again.");
    }
  };
  const streamMode = status.data?.streamMode;
  const streamLabel = !status.data
    ? null
    : status.data.streaming
      ? "Live"
      : status.data.record
        ? "Off"
        : "When watched";

  const hands = controller.hands.size;
  const asks = [...controller.asks.values()];
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-3">
      <div className="grid grid-cols-3 gap-2">
        <Stat
          icon={<Users size={18} weight="bold" />}
          label="On call"
          value={status.data?.liveSeatsUsed}
        />
        <Stat
          icon={<Eye size={18} weight="bold" />}
          label="Watching"
          value={status.data?.viewers}
        />
        <Stat
          icon={<Armchair size={18} weight="bold" />}
          label="Seats"
          value={status.data?.seatCap}
        />
      </div>

      {meeting ? null : (
        <>
          <div className="mt-2 flex items-center gap-3 rounded-2xl bg-(--surface-strong) px-3 py-2.5">
            <Broadcast size={18} weight="bold" className="text-(--muted)" />
            <span className="flex-1 text-sm font-medium">Class stream</span>
            {status.data ? (
              <span
                className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-semibold ${
                  status.data.streaming
                    ? "bg-emerald-500/15 text-emerald-500"
                    : status.data.record
                      ? "bg-amber-400/15 text-amber-500"
                      : "bg-(--hover) text-(--muted)"
                }`}
              >
                <span
                  className={`size-1.5 rounded-full ${status.data.streaming ? "animate-pulse bg-emerald-500" : status.data.record ? "bg-amber-500" : "bg-(--muted)"}`}
                />
                {streamLabel}
              </span>
            ) : null}
          </div>
        </>
      )}
      <SectionTitle>Seats on the call</SectionTitle>
      <div
        role="radiogroup"
        aria-label="Seats on the call"
        title="Lowering never removes anyone: new people watch the stream instead."
        className="flex gap-1 rounded-full bg-(--surface-strong) p-1"
      >
        {caps.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={value === cap}
            disabled={!status.data}
            onClick={() => void changeCap(value)}
            className={`inline-flex h-8 flex-1 cursor-pointer items-center justify-center rounded-full text-[13px] font-semibold tabular-nums transition-colors disabled:cursor-default ${focusRing} ${
              value === cap
                ? "bg-(--accent) text-(--on-accent)"
                : "text-(--muted) hover:text-(--text)"
            }`}
          >
            {value}
          </button>
        ))}
      </div>

      {meeting ? null : (
        <>
          <SectionTitle>Watchers see the class</SectionTitle>
          <div
            role="radiogroup"
            aria-label="Watchers see the class"
            className="grid grid-cols-2 gap-1 rounded-2xl bg-(--surface-strong) p-1"
          >
            {STREAM_MODES.map(([mode, label, hint]) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={mode === streamMode}
                disabled={!status.data}
                onClick={() => {
                  if (mode !== streamMode) void changeStream({ mode });
                }}
                className={`flex cursor-pointer flex-col items-start rounded-xl px-3 py-2 text-left transition-colors disabled:cursor-default ${focusRing} ${
                  mode === streamMode
                    ? "bg-(--accent) text-(--on-accent)"
                    : "text-(--text) hover:bg-(--hover)"
                }`}
              >
                <span className="text-[13px] font-semibold">{label}</span>
                <span
                  className={`text-[11.5px] leading-tight ${mode === streamMode ? "opacity-85" : "text-(--muted)"}`}
                >
                  {hint}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      <label className="mt-1.5 flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl bg-(--surface-strong) px-3">
        <FilmStrip
          size={18}
          weight="bold"
          className="shrink-0 text-(--muted)"
        />
        <span className="flex flex-1 flex-col">
          <span className="text-sm font-medium">Keep a replay</span>
          <span className="text-[11.5px] leading-tight text-(--muted)">
            Off: the stream runs only while someone watches
          </span>
        </span>
        <ToggleSwitch
          label="Keep a replay"
          checked={status.data?.record ?? true}
          disabled={!status.data}
          onChange={(record) => void changeStream({ record })}
        />
      </label>

      <SectionTitle>{meeting ? "Others can" : "Learners can"}</SectionTitle>
      <div className="overflow-hidden rounded-2xl bg-(--surface-strong)">
        {(
          [
            ["microphone", "Turn on their microphone", Microphone],
            ["camera", "Turn on their camera", VideoCamera],
            ["chat", "Send chat messages", ChatCircleText],
            ["screen", "Share their screen", MonitorArrowUp],
          ] as const
        ).map(([what, label, Icon], index) => (
          <label
            key={what}
            className={`flex min-h-12 cursor-pointer items-center gap-3 px-3 ${index > 0 ? "border-t border-(--border)" : ""}`}
          >
            <Icon size={18} weight="bold" className="shrink-0 text-(--muted)" />
            <span className="flex-1 text-sm font-medium">{label}</span>
            <ToggleSwitch
              label={label}
              checked={locks?.[what] ?? what !== "screen"}
              disabled={!locks}
              onChange={(allowed) => void changeLock(what, allowed)}
            />
          </label>
        ))}
      </div>

      {hands > 0 || asks.length > 0 ? (
        <>
          <SectionTitle>Quick actions</SectionTitle>
          <div className="grid gap-1.5">
            {asks.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  for (const ask of asks) onAdmit(ask.userId, ask.name);
                }}
                className={`flex h-11 cursor-pointer items-center gap-3 rounded-2xl bg-(--surface-strong) px-3 text-left text-sm font-medium hover:bg-(--hover) ${focusRing}`}
              >
                <Check
                  size={18}
                  weight="bold"
                  className="text-(--accent-ink,var(--accent))"
                />
                <span className="flex-1">Admit everyone waiting</span>
                <span className="text-(--muted) tabular-nums">
                  {asks.length}
                </span>
              </button>
            ) : null}
            {hands > 0 ? (
              <button
                type="button"
                onClick={() => void controller.lowerAllHands()}
                className={`flex h-11 cursor-pointer items-center gap-3 rounded-2xl bg-(--surface-strong) px-3 text-left text-sm font-medium hover:bg-(--hover) ${focusRing}`}
              >
                <HandPalm
                  size={18}
                  weight="bold"
                  className="text-(--accent-ink,var(--accent))"
                />
                <span className="flex-1">Lower all hands</span>
                <span className="text-(--muted) tabular-nums">{hands}</span>
              </button>
            ) : null}
          </div>
        </>
      ) : null}

      <div className="mt-auto pt-6">
        <button
          type="button"
          onClick={onEndForAll}
          className={`flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-rose-500/12 text-sm font-semibold text-rose-500 ring-1 ring-rose-500/30 transition-colors hover:bg-rose-500 hover:text-white ${focusRing}`}
        >
          <Power size={18} weight="bold" />
          {meeting ? "End meeting for all" : "End class for all"}
        </button>
      </div>
    </div>
  );
}
