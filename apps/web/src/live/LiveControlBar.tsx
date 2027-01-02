import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../components/Button";
import { ArrowsInIcon as ArrowsIn } from "@phosphor-icons/react/ArrowsIn";
import { ArrowsOutIcon as ArrowsOut } from "@phosphor-icons/react/ArrowsOut";
import { CaretUpIcon as CaretUp } from "@phosphor-icons/react/CaretUp";
import { ChatCircleTextIcon as ChatCircleText } from "@phosphor-icons/react/ChatCircleText";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { GearSixIcon as GearSix } from "@phosphor-icons/react/GearSix";
import { HandPalmIcon as HandPalm } from "@phosphor-icons/react/HandPalm";
import { KeyboardIcon as Keyboard } from "@phosphor-icons/react/Keyboard";
import { MicrophoneIcon as Microphone } from "@phosphor-icons/react/Microphone";
import { MicrophoneSlashIcon as MicrophoneSlash } from "@phosphor-icons/react/MicrophoneSlash";
import { MonitorArrowUpIcon as MonitorArrowUp } from "@phosphor-icons/react/MonitorArrowUp";
import { PhoneDisconnectIcon as PhoneDisconnect } from "@phosphor-icons/react/PhoneDisconnect";
import { ShieldCheckIcon as ShieldCheck } from "@phosphor-icons/react/ShieldCheck";
import { SmileyIcon as Smiley } from "@phosphor-icons/react/Smiley";
import { SquaresFourIcon as SquaresFour } from "@phosphor-icons/react/SquaresFour";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { VideoCameraSlashIcon as VideoCameraSlash } from "@phosphor-icons/react/VideoCameraSlash";
import { WarningIcon as Warning } from "@phosphor-icons/react/Warning";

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
import { deviceLabel, uniqueDevices, type LiveDeviceKind } from "./liveDevices";
import { LiveModal, MOD_KEY } from "./LiveDialogs";
import { LIVE_REACTIONS } from "./liveMessages";
import { LiveRoomController } from "./liveRoomController";

export type LivePanel = "people" | "chat" | "host";
export type LiveMenuDialog = "settings" | "layout" | "shortcuts";

/** Meet's control colours on the dark call screen. */
const tone = {
  idle: "bg-(--surface) text-(--text) shadow-[0_1px_2px_rgb(0_0_0/0.12)] ring-1 ring-(--border) ring-inset hover:bg-(--hover)",
  off: "bg-rose-500 text-white hover:bg-rose-600",
  active: "bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover)",
} as const;

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";

/** A round call button; `off` is Meet's red, `active` the accent. */
export function CallButton({
  label,
  shortcut,
  onClick,
  off = false,
  active = false,
  warning = false,
  disabled = false,
  children,
  phone,
  grouped = false,
}: {
  /** Inside a group that draws its own outline (mic and camera). */
  grouped?: boolean;
  label: string;
  shortcut?: string;
  onClick: () => void;
  off?: boolean;
  active?: boolean;
  /** Meet's small "!" badge: the device is blocked or missing. */
  warning?: boolean;
  disabled?: boolean;
  children: ReactNode;
  phone: boolean;
}) {
  const title = shortcut ? `${label} (${shortcut})` : label;
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      aria-pressed={active || undefined}
      disabled={disabled}
      onClick={onClick}
      className={`relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${focusRing} ${
        phone ? "size-12" : "size-11"
      } ${off ? tone.off : active ? tone.active : grouped ? "text-(--text) hover:bg-(--hover)" : tone.idle}`}
    >
      {children}
      {warning ? (
        <span
          aria-hidden
          className="absolute -top-1 -right-1 inline-flex size-4.5 items-center justify-center rounded-full bg-amber-400 text-[#202124] ring-2 ring-(--canvas)"
        >
          <Warning size={11} weight="bold" />
        </span>
      ) : null}
    </button>
  );
}

/** A panel button at the right of the bar: no fill until it is open. */
function PanelButton({
  label,
  shortcut,
  active,
  badge,
  onClick,
  children,
}: {
  label: string;
  shortcut?: string;
  active: boolean;
  badge?: number | "dot" | null;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-pressed={active}
      onClick={onClick}
      className={`relative inline-flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors ${focusRing} ${
        active
          ? "bg-(--accent)/18 text-(--accent-ink,var(--accent))"
          : "text-(--text) hover:bg-(--hover)"
      }`}
    >
      {children}
      {badge === "dot" ? (
        <span className="absolute top-2.5 right-2.5 size-2.5 rounded-full bg-(--accent) ring-2 ring-(--canvas)" />
      ) : badge ? (
        <span className="absolute top-1 right-0.5 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-(--accent) px-1 text-[11px] font-semibold text-(--on-accent)">
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
    </button>
  );
}

/** Mic or camera, with Meet's ˄ menu for picking the device. */
function DeviceControl({
  controller,
  kind,
  on,
  label,
  shortcut,
  warning,
  onToggle,
  iconOn,
  iconOff,
}: {
  controller: LiveRoomController;
  kind: LiveDeviceKind;
  on: boolean;
  label: string;
  shortcut: string;
  warning: boolean;
  onToggle: () => void;
  iconOn: ReactNode;
  iconOff: ReactNode;
}) {
  const active = controller.activeDevice(kind);
  const devices = uniqueDevices(controller.devices[kind], active);
  return (
    <div className="flex items-center rounded-full bg-(--surface) shadow-[0_1px_2px_rgb(0_0_0/0.12)] ring-1 ring-(--border) ring-inset">
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) void controller.refreshDevices();
        }}
      >
        <DropdownMenuTrigger
          aria-label={`${kind === "audioinput" ? "Audio" : "Video"} settings`}
          title={`${kind === "audioinput" ? "Audio" : "Video"} settings`}
          className={`inline-flex h-11 w-8 cursor-pointer items-center justify-center rounded-l-full pl-1 text-(--text) hover:bg-(--hover) ${focusRing}`}
        >
          <CaretUp size={15} weight="bold" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="max-w-80">
          {devices.length === 0 ? (
            <DropdownMenuItem disabled>
              {kind === "audioinput"
                ? "No microphone found"
                : "No camera found"}
            </DropdownMenuItem>
          ) : (
            devices.map((device, index) => (
              <DropdownMenuItem
                key={device.deviceId}
                onClick={() =>
                  void controller.switchDevice(kind, device.deviceId)
                }
              >
                <span className="inline-flex w-4 shrink-0 justify-center">
                  {device.deviceId === active ? <Check weight="bold" /> : null}
                </span>
                <span className="truncate">{deviceLabel(device, index)}</span>
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <CallButton
        phone={false}
        grouped
        label={on ? `Turn off ${label}` : `Turn on ${label}`}
        shortcut={shortcut}
        off={!on}
        warning={warning}
        onClick={onToggle}
      >
        {on ? iconOn : iconOff}
      </CallButton>
    </div>
  );
}

/** Meet's "Send a reaction": a row of emoji above the button. */
function ReactionButton({
  controller,
  phone,
}: {
  controller: LiveRoomController;
  phone: boolean;
}) {
  return (
    <Popover>
      <PopoverTrigger
        aria-label="Send a reaction"
        title="Send a reaction"
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors ${tone.idle} ${focusRing} ${phone ? "size-12" : "size-11"}`}
      >
        <Smiley size={22} weight="bold" />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        sideOffset={10}
        className="w-auto max-w-[calc(100vw-1rem)] rounded-full p-2 shadow-[0_12px_32px_-8px_rgb(0_0_0/0.35)]"
      >
        <div className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {LIVE_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={`React ${emoji}`}
              onClick={() => void controller.sendReaction(emoji)}
              className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full leading-none transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.34,1.56,0.64,1)] hover:-translate-y-1 hover:scale-125 hover:bg-(--hover) active:scale-95 ${phone ? "size-11" : "size-12"}`}
            >
              {/* The size sits on the span: the global "button { font:
                  inherit }" rule outranks text-* on a button. */}
              <span
                aria-hidden="true"
                className={`leading-none ${phone ? "text-[28px]" : "text-[32px]"}`}
              >
                {emoji}
              </span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function LeaveButton({
  onLeave,
  phone,
}: {
  onLeave: () => void;
  phone: boolean;
}) {
  return (
    <button
      type="button"
      aria-label="Leave call"
      title="Leave call"
      onClick={onLeave}
      className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full bg-rose-500 text-white transition-colors hover:bg-rose-600 ${focusRing} ${
        phone ? "h-12 w-16" : "h-11 w-16"
      }`}
    >
      <PhoneDisconnect size={24} weight="fill" />
    </button>
  );
}

/** The time at the bottom left, ticking each minute. */
function useClock(): string {
  const format = () =>
    new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const [time, setTime] = useState(format);
  useEffect(() => {
    const timer = window.setInterval(() => setTime(format()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return time;
}

function useFullscreen(): [boolean, () => void] {
  const [full, setFull] = useState(
    () =>
      typeof document !== "undefined" && Boolean(document.fullscreenElement),
  );
  useEffect(() => {
    const onChange = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };
  return [full, toggle];
}

/**
 * The bar under the stage, as Meet's (prd-v2/16 §2): time and class name
 * on the left; mic, camera, hand, reactions, Present now, More options
 * and the red Leave in the middle; People, Chat and Host controls on the
 * right. On a phone: mic, camera, reactions, More (hand, chat, people,
 * host…) and Leave.
 */
export function LiveControlBar({
  controller,
  title,
  phone,
  panel,
  onPanel,
  onLeave,
  onAskToJoin,
  onMenuDialog,
}: {
  controller: LiveRoomController;
  title: string;
  phone: boolean;
  panel: LivePanel | null;
  onPanel: (panel: LivePanel) => void;
  onLeave: () => void;
  onAskToJoin: () => void;
  onMenuDialog: (dialog: LiveMenuDialog) => void;
}) {
  const time = useClock();
  const [fullscreen, toggleFullscreen] = useFullscreen();
  const local = controller.room.localParticipant;
  const onCall = controller.seat === "live";
  const isHost = controller.isHost;
  const peopleCount = controller.remotes.length + (onCall ? 1 : 0);
  const waiting = isHost && controller.asks.size > 0;
  const presenting = local.isScreenShareEnabled;
  // Stopping a share mid-explanation by a stray click is easy: ask first.
  const [confirmStop, setConfirmStop] = useState(false);
  const present = () => {
    if (presenting) setConfirmStop(true);
    else void controller.togglePresenting();
  };
  const stopDialog = confirmStop ? (
    <LiveModal
      title="Stop presenting?"
      description="Everyone stops seeing your screen."
      onClose={() => setConfirmStop(false)}
      actions={
        <>
          <Button variant="quiet" onClick={() => setConfirmStop(false)}>
            Keep presenting
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setConfirmStop(false);
              void controller.togglePresenting();
            }}
          >
            Stop presenting
          </Button>
        </>
      }
    />
  ) : null;
  // Hosts present from the bar on a computer, and anyone the host lets (in
  // a meeting, everyone). On a phone it sits in More options, and says why
  // when the phone's browser can't share a screen.
  const mayPresent = onCall && controller.allowed("screen");
  const canPresent =
    mayPresent && (presenting || LiveRoomController.canShareScreen);
  const hand = controller.handRaised;
  const micOn = controller.micOn;
  const camOn = controller.camOn;
  const issues = controller.deviceIssues;

  const askButton = (
    <button
      type="button"
      onClick={onAskToJoin}
      className={`inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-full px-5 text-sm font-semibold transition-colors ${focusRing} ${
        phone ? "h-12" : "h-10"
      } ${controller.myAsk === "asking" ? tone.idle : tone.active}`}
    >
      {controller.myAsk === "asking" ? "Cancel request" : "Ask to join"}
    </button>
  );

  const moreItems = (
    <>
      {phone ? (
        <>
          <DropdownMenuItem onClick={() => void controller.setHand(!hand)}>
            <HandPalm weight={hand ? "fill" : "regular"} />
            {hand ? "Lower hand" : "Raise hand"}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onPanel("chat")}>
            <ChatCircleText />
            In-call messages
            {controller.unreadChat > 0 ? ` (${controller.unreadChat})` : ""}
          </DropdownMenuItem>
          {onCall || isHost ? (
            <DropdownMenuItem onClick={() => onPanel("people")}>
              <Users />
              People ({peopleCount})
              {waiting ? ` · ${controller.asks.size} waiting` : ""}
            </DropdownMenuItem>
          ) : null}
          {isHost ? (
            <DropdownMenuItem onClick={() => onPanel("host")}>
              <ShieldCheck />
              Host controls
            </DropdownMenuItem>
          ) : null}
          {mayPresent ? (
            <DropdownMenuItem onClick={present}>
              <MonitorArrowUp weight={presenting ? "fill" : "regular"} />
              {presenting ? "Stop presenting" : "Present now"}
            </DropdownMenuItem>
          ) : null}
        </>
      ) : null}
      {onCall ? (
        <DropdownMenuItem onClick={() => onMenuDialog("layout")}>
          <SquaresFour />
          Change layout
        </DropdownMenuItem>
      ) : null}
      {!phone ? (
        <DropdownMenuItem onClick={toggleFullscreen}>
          {fullscreen ? <ArrowsIn /> : <ArrowsOut />}
          {fullscreen ? "Exit full screen" : "Full screen"}
        </DropdownMenuItem>
      ) : null}
      {onCall ? (
        <DropdownMenuItem onClick={() => onMenuDialog("settings")}>
          <GearSix />
          Settings
        </DropdownMenuItem>
      ) : null}
      {!phone ? (
        <DropdownMenuItem onClick={() => onMenuDialog("shortcuts")}>
          <Keyboard />
          Keyboard shortcuts
        </DropdownMenuItem>
      ) : null}
    </>
  );

  const moreButton = (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="More options"
        title="More options"
        className={`relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors ${tone.idle} ${focusRing} ${phone ? "size-12" : "size-11"}`}
      >
        <DotsThreeVertical size={22} weight="bold" />
        {phone && (controller.unreadChat > 0 || waiting) ? (
          <span className="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-(--accent) ring-2 ring-(--canvas)" />
        ) : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align={phone ? "end" : "center"}>
        {moreItems}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  if (phone) {
    return (
      <div className="flex shrink-0 items-center justify-center gap-3 px-3 pt-2 pb-[max(14px,var(--app-inset-bottom))]">
        {stopDialog}
        {onCall ? (
          <>
            <CallButton
              phone
              label={micOn ? "Turn off microphone" : "Turn on microphone"}
              off={!micOn}
              warning={Boolean(issues.microphone)}
              onClick={() => void controller.toggleMicrophone()}
            >
              {micOn ? (
                <Microphone size={22} weight="bold" />
              ) : (
                <MicrophoneSlash size={22} weight="bold" />
              )}
            </CallButton>
            <CallButton
              phone
              label={camOn ? "Turn off camera" : "Turn on camera"}
              off={!camOn}
              warning={Boolean(issues.camera)}
              onClick={() => void controller.toggleCamera()}
            >
              {camOn ? (
                <VideoCamera size={22} weight="bold" />
              ) : (
                <VideoCameraSlash size={22} weight="bold" />
              )}
            </CallButton>
          </>
        ) : (
          askButton
        )}
        <ReactionButton controller={controller} phone />
        {moreButton}
        <LeaveButton onLeave={onLeave} phone />
      </div>
    );
  }

  return (
    <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-4 px-4 pt-2 pb-[max(1rem,var(--app-inset-bottom))]">
      {stopDialog}
      <p className="m-0 flex min-w-0 items-center text-[15px] text-(--text)">
        <span className="shrink-0 font-medium">{time}</span>
        <span aria-hidden className="mx-3 h-4 w-px shrink-0 bg-(--border)" />
        <span className="truncate font-medium">{title}</span>
      </p>
      <div className="flex items-center gap-2.5">
        {onCall ? (
          <>
            <DeviceControl
              controller={controller}
              kind="audioinput"
              on={micOn}
              label="microphone"
              shortcut={`${MOD_KEY} + D`}
              warning={Boolean(issues.microphone)}
              onToggle={() => void controller.toggleMicrophone()}
              iconOn={<Microphone size={22} weight="bold" />}
              iconOff={<MicrophoneSlash size={22} weight="bold" />}
            />
            <DeviceControl
              controller={controller}
              kind="videoinput"
              on={camOn}
              label="camera"
              shortcut={`${MOD_KEY} + E`}
              warning={Boolean(issues.camera)}
              onToggle={() => void controller.toggleCamera()}
              iconOn={<VideoCamera size={22} weight="bold" />}
              iconOff={<VideoCameraSlash size={22} weight="bold" />}
            />
          </>
        ) : null}
        <CallButton
          phone={false}
          label={hand ? "Lower hand" : "Raise hand"}
          shortcut={`${MOD_KEY} + Alt + H`}
          active={hand}
          onClick={() => void controller.setHand(!hand)}
        >
          <HandPalm size={22} weight="bold" />
        </CallButton>
        <ReactionButton controller={controller} phone={false} />
        {canPresent ? (
          <CallButton
            phone={false}
            label={presenting ? "Stop presenting" : "Present now"}
            active={presenting}
            onClick={present}
          >
            <MonitorArrowUp size={22} weight="bold" />
          </CallButton>
        ) : null}
        {!onCall ? askButton : null}
        {moreButton}
        <LeaveButton onLeave={onLeave} phone={false} />
      </div>
      <div className="flex items-center justify-end gap-1">
        {onCall || isHost ? (
          <PanelButton
            label="People"
            shortcut={`${MOD_KEY} + Alt + P`}
            active={panel === "people"}
            badge={waiting ? "dot" : peopleCount}
            onClick={() => onPanel("people")}
          >
            <Users size={22} weight="bold" />
          </PanelButton>
        ) : null}
        <PanelButton
          label="Chat with everyone"
          shortcut={`${MOD_KEY} + Alt + C`}
          active={panel === "chat"}
          badge={controller.unreadChat > 0 ? controller.unreadChat : null}
          onClick={() => onPanel("chat")}
        >
          <ChatCircleText size={22} weight="bold" />
        </PanelButton>
        {isHost ? (
          <PanelButton
            label="Host controls"
            active={panel === "host"}
            onClick={() => onPanel("host")}
          >
            <ShieldCheck size={22} weight="bold" />
          </PanelButton>
        ) : null}
      </div>
    </div>
  );
}
