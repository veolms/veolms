import type { ReactNode } from "react";
import { ArrowSquareUpIcon as ArrowSquareUp } from "@phosphor-icons/react/ArrowSquareUp";
import { ChatCircleTextIcon as ChatCircleText } from "@phosphor-icons/react/ChatCircleText";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { HandPalmIcon as HandPalm } from "@phosphor-icons/react/HandPalm";
import { MicrophoneIcon as Microphone } from "@phosphor-icons/react/Microphone";
import { MicrophoneSlashIcon as MicrophoneSlash } from "@phosphor-icons/react/MicrophoneSlash";
import { PhoneDisconnectIcon as PhoneDisconnect } from "@phosphor-icons/react/PhoneDisconnect";
import { ShieldCheckIcon as ShieldCheck } from "@phosphor-icons/react/ShieldCheck";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { VideoCameraSlashIcon as VideoCameraSlash } from "@phosphor-icons/react/VideoCameraSlash";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import type { LiveRoomController } from "./liveRoomController";

export type LivePanel = "people" | "chat" | "host";

/** A round call button: `off` is the red state Meet uses for mic/camera off. */
export function CallButton({
  label,
  onClick,
  off = false,
  active = false,
  badge,
  children,
  phone,
}: {
  label: string;
  onClick: () => void;
  off?: boolean;
  active?: boolean;
  badge?: number | "dot" | null;
  children: ReactNode;
  phone: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active || undefined}
      onClick={onClick}
      className={`relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) ${
        phone ? "size-11" : "size-12"
      } ${
        off
          ? "bg-rose-500 text-white hover:bg-rose-600"
          : active
            ? "bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover)"
            : "bg-white/12 text-white hover:bg-white/20"
      }`}
    >
      {children}
      {badge === "dot" ? (
        <span className="absolute top-1 right-1 size-2.5 rounded-full bg-(--accent) ring-2 ring-[#16171a]" />
      ) : badge ? (
        <span className="absolute -top-1 -right-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-(--accent) px-1 text-[11px] font-bold text-(--on-accent)">
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
    </button>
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
      className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full bg-rose-500 text-white transition-colors hover:bg-rose-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) ${
        phone ? "h-11 w-14" : "ml-2 h-12 w-16"
      }`}
    >
      <PhoneDisconnect size={22} weight="fill" />
    </button>
  );
}

function clock(): string {
  return new Date().toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * The bar under the stage (prd-v2/02 §5): time and class name on the
 * left, call controls in the middle with Leave apart in red, panels on the
 * right. On a phone the panels and the hand move into the ⋮ menu.
 */
export function LiveControlBar({
  controller,
  title,
  phone,
  panel,
  onPanel,
  onLeave,
  onAskToJoin,
}: {
  controller: LiveRoomController;
  title: string;
  phone: boolean;
  panel: LivePanel | null;
  onPanel: (panel: LivePanel) => void;
  onLeave: () => void;
  onAskToJoin: () => void;
}) {
  const local = controller.room.localParticipant;
  const onCall = controller.seat === "live";
  const isHost = controller.isHost;
  const peopleCount = controller.remotes.length + (onCall ? 1 : 0);
  const waiting =
    isHost && (controller.asks.size > 0 || controller.hands.size > 0);
  const canPresent = onCall && isHost && !phone;
  const presenting = local.isScreenShareEnabled;
  const hand = controller.handRaised;
  const iconSize = phone ? 20 : 22;

  const callControls = onCall ? (
    <>
      <CallButton
        phone={phone}
        label={
          local.isMicrophoneEnabled
            ? "Turn off microphone"
            : "Turn on microphone"
        }
        off={!local.isMicrophoneEnabled}
        onClick={() => void controller.toggleMicrophone()}
      >
        {local.isMicrophoneEnabled ? (
          <Microphone size={iconSize} weight="fill" />
        ) : (
          <MicrophoneSlash size={iconSize} weight="fill" />
        )}
      </CallButton>
      <CallButton
        phone={phone}
        label={local.isCameraEnabled ? "Turn off camera" : "Turn on camera"}
        off={!local.isCameraEnabled}
        onClick={() => void controller.toggleCamera()}
      >
        {local.isCameraEnabled ? (
          <VideoCamera size={iconSize} weight="fill" />
        ) : (
          <VideoCameraSlash size={iconSize} weight="fill" />
        )}
      </CallButton>
    </>
  ) : (
    <button
      type="button"
      onClick={onAskToJoin}
      className={`inline-flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full bg-(--accent) px-4 text-sm font-semibold text-(--on-accent) transition-colors hover:bg-(--accent-hover) ${
        controller.myAsk === "asking" ? "opacity-80" : ""
      }`}
    >
      {controller.myAsk === "asking" ? "Asking to join…" : "Ask to join"}
    </button>
  );

  if (phone) {
    return (
      <div className="flex shrink-0 items-center justify-center gap-3 px-3 pt-2 pb-[max(12px,env(safe-area-inset-bottom))]">
        {callControls}
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="More options"
            className="relative inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/12 text-white"
          >
            <DotsThreeVertical size={20} weight="bold" />
            {controller.unreadChat > 0 || waiting ? (
              <span className="absolute top-1 right-1 size-2.5 rounded-full bg-(--accent) ring-2 ring-[#16171a]" />
            ) : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="center">
            <DropdownMenuItem onClick={() => void controller.setHand(!hand)}>
              <HandPalm weight={hand ? "fill" : "regular"} />
              {hand ? "Lower hand" : "Raise hand"}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onPanel("chat")}>
              <ChatCircleText />
              Chat with everyone
              {controller.unreadChat > 0 ? ` (${controller.unreadChat})` : ""}
            </DropdownMenuItem>
            {onCall || isHost ? (
              <DropdownMenuItem onClick={() => onPanel("people")}>
                <Users />
                People ({peopleCount})
              </DropdownMenuItem>
            ) : null}
            {isHost ? (
              <DropdownMenuItem onClick={() => onPanel("host")}>
                <ShieldCheck />
                Host controls
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        <LeaveButton onLeave={onLeave} phone />
      </div>
    );
  }

  return (
    <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-3">
      <p className="m-0 min-w-0 truncate text-sm text-white/85">
        <span className="font-medium text-white">{clock()}</span>
        <span className="mx-2 text-white/40">|</span>
        {title}
      </p>
      <div className="flex items-center gap-2.5">
        {callControls}
        <CallButton
          phone={false}
          label={hand ? "Lower hand" : "Raise hand"}
          active={hand}
          onClick={() => void controller.setHand(!hand)}
        >
          <HandPalm size={iconSize} weight={hand ? "fill" : "regular"} />
        </CallButton>
        {canPresent ? (
          <CallButton
            phone={false}
            label={presenting ? "Stop presenting" : "Present now"}
            active={presenting}
            onClick={() => void controller.togglePresenting()}
          >
            <ArrowSquareUp
              size={iconSize}
              weight={presenting ? "fill" : "regular"}
            />
          </CallButton>
        ) : null}
        <LeaveButton onLeave={onLeave} phone={false} />
      </div>
      <div className="flex items-center justify-end gap-1.5">
        {onCall || isHost ? (
          <CallButton
            phone={false}
            label="Show everyone"
            active={panel === "people"}
            badge={peopleCount}
            onClick={() => onPanel("people")}
          >
            <Users size={iconSize} />
          </CallButton>
        ) : null}
        <CallButton
          phone={false}
          label="Chat with everyone"
          active={panel === "chat"}
          badge={controller.unreadChat || null}
          onClick={() => onPanel("chat")}
        >
          <ChatCircleText size={iconSize} />
        </CallButton>
        {isHost ? (
          <CallButton
            phone={false}
            label="Host controls"
            active={panel === "host"}
            badge={waiting ? "dot" : null}
            onClick={() => onPanel("host")}
          >
            <ShieldCheck size={iconSize} />
          </CallButton>
        ) : null}
      </div>
    </div>
  );
}
