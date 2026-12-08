import { useEffect, useRef } from "react";
import { Track, type Participant, type VideoTrack } from "livekit-client";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { HandPalmIcon as HandPalm } from "@phosphor-icons/react/HandPalm";
import { MicrophoneSlashIcon as MicrophoneSlash } from "@phosphor-icons/react/MicrophoneSlash";
import { WifiSlashIcon as WifiSlash } from "@phosphor-icons/react/WifiSlash";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { participantInfo, type LiveRoomController } from "./liveRoomController";

/** Plays one video track; LiveKit picks the layer from the element's size. */
export function LiveTrackVideo({
  track,
  mirror = false,
  fit = "cover",
}: {
  track: VideoTrack;
  mirror?: boolean;
  fit?: "cover" | "contain";
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={`size-full ${fit === "cover" ? "object-cover" : "object-contain"} ${mirror ? "-scale-x-100" : ""}`}
    />
  );
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    parts.length > 1
      ? `${parts[0]![0] ?? ""}${parts.at(-1)![0] ?? ""}`
      : (parts[0]?.slice(0, 2) ?? "?");
  return letters.toUpperCase();
}

export function LiveInitials({
  name,
  className = "",
}: {
  name: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-(--accent) font-semibold text-(--on-accent) ${className}`}
    >
      {initialsOf(name)}
    </span>
  );
}

const roleLabel = { host: "Host", cohost: "Co-host", participant: null };

/**
 * One person on the call: their camera, or their initials when it is off;
 * name, muted mic, speaking ring and raised hand as Meet draws them. Hosts
 * get a menu on other people's tiles.
 */
export function LiveTile({
  controller,
  participant,
  handOrder,
  onSendToWatching,
  onRemove,
}: {
  controller: LiveRoomController;
  participant: Participant;
  handOrder: number | null;
  onSendToWatching?: (userId: string, name: string) => void;
  onRemove?: (userId: string, name: string) => void;
}) {
  const isSelf = participant === controller.room.localParticipant;
  const info = participantInfo(participant);
  const name = participant.name || "Guest";
  const camera = participant.getTrackPublication(Track.Source.Camera);
  const cameraTrack =
    camera && !camera.isMuted && camera.track
      ? (camera.track as VideoTrack)
      : null;
  const muted = !participant.isMicrophoneEnabled;
  const weak = participant.connectionQuality === "poor";
  const canManage = controller.isHost && !isSelf && info.role === "participant";
  return (
    <div
      className={`group relative isolate flex size-full min-h-0 items-center justify-center overflow-hidden rounded-xl bg-[#2a2c30] ${
        participant.isSpeaking && !muted
          ? "ring-3 ring-(--accent) ring-inset"
          : ""
      }`}
    >
      {cameraTrack ? (
        <LiveTrackVideo track={cameraTrack} mirror={isSelf} />
      ) : (
        <LiveInitials
          name={name}
          className="aspect-square h-[clamp(2.5rem,38%,6rem)] text-[clamp(0.9rem,3vw,1.8rem)]"
        />
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end bg-linear-to-t from-black/60 to-transparent px-3 pt-6 pb-2">
        <span className="truncate text-[13px] font-medium text-white">
          {name}
          {isSelf ? " (You)" : ""}
          {roleLabel[info.role] ? (
            <span className="ml-1.5 text-white/70">
              · {roleLabel[info.role]}
            </span>
          ) : null}
        </span>
      </div>
      <div className="absolute top-2 left-2 flex items-center gap-1.5">
        {handOrder !== null ? (
          <span className="inline-flex h-7 items-center gap-1 rounded-full bg-white px-2 text-[12px] font-semibold text-[#1f1f1f]">
            <HandPalm size={14} weight="fill" />
            {handOrder}
          </span>
        ) : null}
        {weak ? (
          <span
            title="Weak connection"
            className="inline-flex size-7 items-center justify-center rounded-full bg-black/55 text-amber-300"
          >
            <WifiSlash size={14} weight="bold" />
          </span>
        ) : null}
      </div>
      <div className="absolute top-2 right-2 flex items-center gap-1.5">
        {muted ? (
          <span
            title="Microphone off"
            className="inline-flex size-7 items-center justify-center rounded-full bg-black/55 text-white"
          >
            <MicrophoneSlash size={14} weight="bold" />
          </span>
        ) : null}
        {canManage && (onSendToWatching || onRemove) ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`More options for ${name}`}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 [@media(hover:none)]:opacity-100"
            >
              <DotsThreeVertical size={16} weight="bold" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {onSendToWatching ? (
                <DropdownMenuItem
                  onClick={() => onSendToWatching(info.userId, name)}
                >
                  Move to watching
                </DropdownMenuItem>
              ) : null}
              {onRemove ? (
                <DropdownMenuItem
                  className="text-rose-500"
                  onClick={() => onRemove(info.userId, name)}
                >
                  Remove from class
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </div>
  );
}
