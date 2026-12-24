import { useEffect, useRef, useState } from "react";
import { Track, type Participant, type VideoTrack } from "livekit-client";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { HandPalmIcon as HandPalm } from "@phosphor-icons/react/HandPalm";
import { MicrophoneSlashIcon as MicrophoneSlash } from "@phosphor-icons/react/MicrophoneSlash";
import { PushPinIcon as PushPin } from "@phosphor-icons/react/PushPin";
import { PushPinSlashIcon as PushPinSlash } from "@phosphor-icons/react/PushPinSlash";
import { WifiSlashIcon as WifiSlash } from "@phosphor-icons/react/WifiSlash";
import type {
  AvatarImageVariant,
  LiveModerateRequest,
} from "@veolms/contracts";

import { ResponsiveAvatar } from "../components/ResponsiveAvatar";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import type { LiveReaction } from "./liveMessages";
import { participantInfo, type LiveRoomController } from "./liveRoomController";

/** Plays one video track; LiveKit picks the layer from the element's size. */
export function LiveTrackVideo({
  track,
  mirror = false,
  fit = "cover",
  onShape,
}: {
  track: VideoTrack;
  mirror?: boolean;
  fit?: "cover" | "contain";
  /** Told the picture's width ÷ height, and again whenever it changes. */
  onShape?: (ratio: number) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  // Held in a ref: a parent passes a new function on each render, and asking
  // again because of that renders the parent again, without end.
  const shapeRef = useRef(onShape);
  useEffect(() => {
    shapeRef.current = onShape;
  });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const report = () => {
      if (element.videoWidth > 0 && element.videoHeight > 0) {
        shapeRef.current?.(element.videoWidth / element.videoHeight);
      }
    };
    report();
    element.addEventListener("resize", report);
    element.addEventListener("loadedmetadata", report);
    return () => {
      element.removeEventListener("resize", report);
      element.removeEventListener("loadedmetadata", report);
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
  // Meet shows one letter; two read better for Indian full names.
  const letters =
    parts.length > 1
      ? `${parts[0]![0] ?? ""}${parts.at(-1)![0] ?? ""}`
      : (parts[0]?.slice(0, 1) ?? "?");
  return letters.toUpperCase();
}

/**
 * A steady colour per person, as Meet gives each avatar its own: the same
 * name is the same colour on every screen. Muted tones that read on the
 * dark stage and keep white letters legible.
 */
const AVATAR_COLOURS = [
  "bg-[#1e8e3e]",
  "bg-[#d93025]",
  "bg-[#1a73e8]",
  "bg-[#e37400]",
  "bg-[#9334e6]",
  "bg-[#c5221f]",
  "bg-[#007b83]",
  "bg-[#b06000]",
  "bg-[#3949ab]",
  "bg-[#ad1457]",
] as const;

function colourOf(key: string): string {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return AVATAR_COLOURS[Math.abs(hash) % AVATAR_COLOURS.length]!;
}

/**
 * A person's picture, round: their profile photo when they have one, else
 * their initials on a colour of their own (also when the photo won't load).
 */
export function LiveInitials({
  name,
  colourKey,
  src,
  srcSet,
  pixels = 40,
  className = "",
}: {
  name: string;
  /** What picks the colour (the user id); the name when not given. */
  colourKey?: string;
  /** Their profile photo. */
  src?: string | null;
  srcSet?: readonly AvatarImageVariant[] | null;
  /** About how big it is drawn, so the smallest fitting copy loads. */
  pixels?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (src && failed !== src) {
    return (
      <span
        aria-hidden
        className={`inline-flex shrink-0 overflow-hidden rounded-full bg-(--surface-strong) select-none ${className}`}
      >
        <ResponsiveAvatar
          src={src}
          srcSet={srcSet ?? null}
          sizes={`${pixels}px`}
          width={pixels}
          height={pixels}
          alt=""
          draggable={false}
          onError={() => setFailed(src)}
          className="size-full object-cover"
        />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-medium text-white select-none ${colourOf(colourKey ?? name)} ${className}`}
    >
      {initialsOf(name)}
    </span>
  );
}

/** Meet's three moving bars for someone talking, from their audio level. */
export function VoiceBars({ level }: { level: number }) {
  const bar = (scale: number) =>
    `${Math.max(4, Math.min(14, 4 + level * 30 * scale))}px`;
  return (
    <span
      aria-hidden
      className="inline-flex size-6.5 items-center justify-center gap-0.5 rounded-full bg-(--accent)"
    >
      {[0.6, 1, 0.6].map((scale, index) => (
        <span
          key={index}
          className="w-1 rounded-full bg-(--on-accent) transition-[height] duration-100"
          style={{ height: bar(scale) }}
        />
      ))}
    </span>
  );
}

const roleLabel = { host: "Host", cohost: "Co-host", participant: null };

const badgeClass =
  "inline-flex size-6.5 items-center justify-center rounded-full bg-[#202124]/70 text-white";

/**
 * One person on the call as Meet draws them: camera, or a coloured circle
 * with their initials; name bottom left; a muted badge or moving voice bars
 * top right; an accent outline while they speak; hand and reaction top
 * left. Pointing at the tile shows Pin and, for hosts, More options.
 */
export function LiveTile({
  controller,
  participant,
  handOrder,
  reaction,
  pinned,
  onPin,
  onSendToWatching,
  onRemove,
  onModerate,
  small = false,
}: {
  controller: LiveRoomController;
  participant: Participant;
  handOrder: number | null;
  reaction?: LiveReaction | null;
  pinned?: boolean;
  onPin?: (identity: string | null) => void;
  onSendToWatching?: (userId: string, name: string) => void;
  onRemove?: (userId: string, name: string) => void;
  /** Host: mute, or keep the mic off for the rest of the meeting. */
  onModerate?: (
    action: LiveModerateRequest["action"],
    target: { userId: string; name: string },
  ) => void;
  /** A side-column or floating tile: smaller type and badges. */
  small?: boolean;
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
  const speaking = participant.isSpeaking && !muted;
  const weak = participant.connectionQuality === "poor";
  const canManage = controller.isHost && !isSelf && info.role === "participant";
  const label = `${name}${isSelf ? " (You)" : ""}`;
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div
      className={`group relative isolate flex size-full min-h-0 items-center justify-center overflow-hidden rounded-2xl bg-(--surface-strong) ring-1 ring-(--border) ring-inset [container-type:size] ${
        speaking ? "outline-3 -outline-offset-3 outline-(--accent)" : ""
      }`}
    >
      {cameraTrack ? (
        <LiveTrackVideo track={cameraTrack} mirror={isSelf} />
      ) : (
        <LiveInitials
          name={name}
          colourKey={info.userId}
          src={info.avatar}
          pixels={small ? 64 : 160}
          // Small tiles lift the circle clear of the name below it.
          className={`aspect-square h-[min(38cqh,30cqw,7rem)] text-[min(14cqh,11cqw,2.6rem)] ${small ? "-mt-4 min-h-6" : "min-h-8"}`}
        />
      )}

      {/* Name, bottom left, on a dark label that reads on video and on
          the light tiles of a light theme alike. */}
      <div className="pointer-events-none absolute bottom-2 left-2 flex max-w-[calc(100%-5.5rem)] items-center rounded-lg bg-black/55 px-2 py-0.5 backdrop-blur-sm">
        <span
          className={`truncate font-medium text-white ${small ? "text-[12px]" : "text-[13px]"}`}
        >
          {label}
          {roleLabel[info.role] && !small ? (
            <span className="text-white/75">
              <span aria-hidden className="mx-1.5">
                ·
              </span>
              {roleLabel[info.role]}
            </span>
          ) : null}
        </span>
      </div>

      <div className="absolute top-2 left-2 flex items-center gap-1.5">
        {handOrder !== null ? (
          <span
            title="Hand raised"
            className="inline-flex h-6.5 items-center gap-1 rounded-full bg-white px-2 text-[12px] font-semibold text-[#202124]"
          >
            <HandPalm size={14} weight="fill" />
            {handOrder}
          </span>
        ) : null}
        {reaction ? (
          <span
            aria-label={`${name} reacted ${reaction}`}
            className={`inline-flex items-center justify-center rounded-full bg-[#202124]/70 leading-none backdrop-blur-sm ${small ? "size-9 text-[22px]" : "size-12 text-[30px]"}`}
          >
            {reaction}
          </span>
        ) : null}
        {weak ? (
          <span
            title="Weak connection"
            className={`${badgeClass} text-amber-300`}
          >
            <WifiSlash size={14} weight="bold" />
          </span>
        ) : null}
      </div>

      <div className="absolute top-2 right-2">
        {muted ? (
          <span title="Microphone off" className={badgeClass}>
            <MicrophoneSlash size={14} weight="bold" />
          </span>
        ) : speaking ? (
          <VoiceBars level={participant.audioLevel} />
        ) : null}
      </div>

      {/* Pin and More options: a small pill bottom right while pointing
          at the tile, clear of the face in the middle and the name. */}
      {onPin || canManage ? (
        <div
          className={`absolute right-2 bottom-2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:hidden ${menuOpen ? "opacity-100" : ""}`}
        >
          <div className="flex items-center gap-0.5 rounded-full bg-[#202124]/75 p-0.5 backdrop-blur-sm">
            {onPin ? (
              <button
                type="button"
                aria-label={pinned ? `Unpin ${name}` : `Pin ${name}`}
                title={pinned ? "Unpin" : "Pin"}
                onClick={() => onPin(pinned ? null : participant.identity)}
                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/15"
              >
                {pinned ? <PushPinSlash size={16} /> : <PushPin size={16} />}
              </button>
            ) : null}
            {canManage && (onSendToWatching || onRemove) ? (
              <DropdownMenu onOpenChange={setMenuOpen}>
                <DropdownMenuTrigger
                  aria-label={`More options for ${name}`}
                  title="More options"
                  className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/15"
                >
                  <DotsThreeVertical size={16} weight="bold" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {onModerate && !muted ? (
                    <DropdownMenuItem
                      onClick={() =>
                        onModerate("mute", { userId: info.userId, name })
                      }
                    >
                      Mute
                    </DropdownMenuItem>
                  ) : null}
                  {onModerate ? (
                    controller.micBlocked.has(info.userId) ? (
                      <DropdownMenuItem
                        onClick={() =>
                          onModerate("allow-mic", { userId: info.userId, name })
                        }
                      >
                        Allow microphone again
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        onClick={() =>
                          onModerate("block-mic", { userId: info.userId, name })
                        }
                      >
                        Mute for the whole meeting
                      </DropdownMenuItem>
                    )
                  ) : null}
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
                      Remove from the class
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
