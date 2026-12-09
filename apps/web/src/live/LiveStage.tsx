import { useState, type ReactNode } from "react";
import { Track, type Participant, type VideoTrack } from "livekit-client";

import type { LiveReaction } from "./liveMessages";
import { participantInfo, type LiveRoomController } from "./liveRoomController";
import { LiveTile, LiveTrackVideo } from "./LiveTile";

/** Meet's layouts (More options → Change layout). */
export type LiveLayout = "auto" | "tiled" | "spotlight" | "sidebar";

/** Video tiles shown at once (prd-v2/02 §6: a cap keeps download low). */
const TILE_LIMIT = { desktop: 9, phone: 4 } as const;
const TILED_LIMIT = { desktop: 16, phone: 6 } as const;
const SIDE_TILES = { desktop: 4, phone: 4 } as const;

/**
 * Who is shown first: hosts, then whoever spoke last, then people with a
 * camera on, then the rest in join order. The viewer's own tile comes
 * after the hosts so they always see themselves.
 */
export function orderParticipants(
  controller: LiveRoomController,
): Participant[] {
  const local = controller.room.localParticipant;
  const remotes = controller.remotes;
  const rank = (participant: Participant): number => {
    if (participantInfo(participant).role !== "participant") return 0;
    if (participant === local) return 1;
    if (participant.isSpeaking) return 2;
    if (participant.isCameraEnabled) return 3;
    return 4;
  };
  const everyone: Participant[] =
    controller.seat === "live" ? [local, ...remotes] : remotes;
  return everyone
    .map((participant, index) => ({ participant, index }))
    .sort(
      (a, b) =>
        rank(a.participant) - rank(b.participant) ||
        (b.participant.lastSpokeAt?.getTime() ?? 0) -
          (a.participant.lastSpokeAt?.getTime() ?? 0) ||
        a.index - b.index,
    )
    .map(({ participant }) => participant);
}

/** The speaker to put on the big screen: pinned, else the last to talk. */
function mainSpeaker(
  controller: LiveRoomController,
  people: Participant[],
  pinned: string | null,
): Participant | undefined {
  const local = controller.room.localParticipant;
  const byPin = pinned
    ? people.find((participant) => participant.identity === pinned)
    : undefined;
  if (byPin) return byPin;
  const others = people.filter((participant) => participant !== local);
  return (
    [...others].sort(
      (a, b) =>
        (b.lastSpokeAt?.getTime() ?? 0) - (a.lastSpokeAt?.getTime() ?? 0),
    )[0] ?? people[0]
  );
}

function gridColumns(count: number, phone: boolean): string {
  if (phone) return count <= 2 ? "grid-cols-1" : "grid-cols-2";
  if (count <= 1) return "grid-cols-1";
  if (count <= 4) return "grid-cols-2";
  if (count <= 9) return "grid-cols-3";
  return "grid-cols-4";
}

function MoreTile({ count }: { count: number }) {
  return (
    <div className="flex size-full min-h-0 items-center justify-center rounded-2xl bg-(--surface-strong) text-sm font-medium text-(--text) ring-1 ring-(--border) ring-inset">
      {count} more
    </div>
  );
}

/** A grid cell that keeps its tile 16:9, as large as the cell allows. */
function Cell({ children }: { children: ReactNode }) {
  return (
    <div className="flex size-full min-h-0 min-w-0 items-center justify-center [container-type:size]">
      <div className="aspect-video w-[min(100cqw,calc(100cqh*16/9))]">
        {children}
      </div>
    </div>
  );
}

/**
 * Someone else's shared screen, in a box the shape of their screen and as
 * large as the space allows, so a wide screen on a tall phone has no black
 * bands above and below it.
 */
function SharedScreen({
  track,
  label,
  ratio,
  onShape,
}: {
  track: VideoTrack;
  label: string;
  ratio: number;
  onShape: (ratio: number) => void;
}) {
  return (
    <div className="flex size-full min-h-0 min-w-0 items-center justify-center [container-type:size]">
      <div
        className="relative max-h-full max-w-full overflow-hidden rounded-2xl bg-black"
        style={{
          aspectRatio: ratio,
          width: `min(100cqw, calc(100cqh * ${ratio}))`,
        }}
      >
        <LiveTrackVideo track={track} fit="contain" onShape={onShape} />
        <span className="absolute bottom-2 left-3 text-[13px] font-medium text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]">
          {label}
        </span>
      </div>
    </div>
  );
}

/**
 * The stage, as Meet lays it out:
 * - Auto: two people → the other fills the stage and you float bottom
 *   right; more → a grid of up to 9 (4 on a phone) with "N more";
 *   someone presenting → their screen with a column of tiles.
 * - Tiled: a bigger grid (16) without the floating self view.
 * - Spotlight: only the presentation, or the speaker.
 * - Sidebar: the presentation or speaker, with tiles at the side.
 * Pinning someone puts them on the big screen in any layout.
 */
export function LiveStage({
  controller,
  phone,
  layout,
  pinned,
  onPin,
  onSendToWatching,
  onRemove,
}: {
  controller: LiveRoomController;
  phone: boolean;
  layout: LiveLayout;
  pinned: string | null;
  onPin: (identity: string | null) => void;
  onSendToWatching: (userId: string, name: string) => void;
  onRemove: (userId: string, name: string) => void;
}) {
  // The shared screen's shape, for the screen it belongs to.
  const [shareShape, setShareShape] = useState<{
    sid: string;
    ratio: number;
  } | null>(null);
  const people = orderParticipants(controller);
  const local = controller.room.localParticipant;
  const handOrder = new Map(
    [...controller.hands.values()]
      .sort((a, b) => a.at - b.at)
      .map((hand, index) => [hand.userId, index + 1]),
  );
  // The newest reaction of each person shows on their tile for a moment.
  const reactionOf = new Map<string, LiveReaction>();
  for (const reaction of controller.reactions) {
    reactionOf.set(reaction.userId, reaction.emoji);
  }
  const tile = (participant: Participant, small = false) => {
    const { userId } = participantInfo(participant);
    return (
      <LiveTile
        controller={controller}
        participant={participant}
        handOrder={handOrder.get(userId) ?? null}
        reaction={reactionOf.get(userId) ?? null}
        pinned={pinned === participant.identity}
        onPin={onPin}
        onSendToWatching={onSendToWatching}
        onRemove={onRemove}
        small={small}
      />
    );
  };
  const cell = (participant: Participant, small = false) => (
    <Cell key={participant.identity}>{tile(participant, small)}</Cell>
  );

  const presenter = controller.presenter;
  const share = presenter?.getTrackPublication(Track.Source.ScreenShare);
  const shareTrack = share?.track as VideoTrack | undefined;
  const presenting = Boolean(presenter && shareTrack);
  const shareSid = shareTrack?.sid ?? "";
  const shareRatio = shareShape?.sid === shareSid ? shareShape.ratio : 16 / 9;
  const pinnedPerson = pinned
    ? people.find((participant) => participant.identity === pinned)
    : undefined;

  // A big main view (presentation or one person) with tiles at the side.
  const focus =
    (presenting && layout !== "tiled") ||
    Boolean(pinnedPerson) ||
    layout === "spotlight" ||
    layout === "sidebar";
  if (focus && people.length > 0) {
    const speaker = presenting
      ? null
      : (pinnedPerson ?? mainSpeaker(controller, people, pinned));
    const isSelfPresenting = presenter === local;
    const main =
      presenting && presenter && shareTrack ? (
        isSelfPresenting ? (
          <div className="relative size-full overflow-hidden rounded-2xl bg-black">
            <div className="flex size-full flex-col items-center justify-center gap-2 px-6 text-center text-white">
              <p className="m-0 text-lg font-medium">You are presenting</p>
              <p className="m-0 max-w-sm text-sm text-white/70">
                Everyone sees your screen. To stop, press Stop presenting in the
                bar below or in your browser.
              </p>
            </div>
          </div>
        ) : (
          <SharedScreen
            key={shareTrack.sid ?? presenter.identity}
            track={shareTrack}
            label={`${presenter.name || "Someone"} is presenting`}
            ratio={shareRatio}
            onShape={(ratio) => setShareShape({ sid: shareSid, ratio })}
          />
        )
      ) : speaker ? (
        tile(speaker)
      ) : null;
    const sidePeople =
      layout === "spotlight"
        ? []
        : people.filter((participant) => participant !== speaker);
    const sideLimit = SIDE_TILES[phone ? "phone" : "desktop"];
    // "1 more" would take a tile's room anyway: show that person instead.
    const side =
      sidePeople.length <= sideLimit + 1
        ? sidePeople
        : sidePeople.slice(0, sideLimit);
    const hidden = sidePeople.length - side.length;
    if (phone) {
      // A phone: the presentation (or person) across the top at its own
      // shape, the others under it two to a row, the group centred.
      const ratio = presenting && !isSelfPresenting ? shareRatio : 16 / 9;
      const tiles = side.length + (hidden > 0 ? 1 : 0);
      return (
        <div className="flex size-full min-h-0 flex-col justify-center gap-2 overflow-hidden [container-type:size]">
          <div
            className="relative mx-auto shrink-0"
            style={{
              aspectRatio: ratio,
              width: `min(100cqw, calc(${tiles > 0 ? 60 : 100}cqh * ${ratio}))`,
            }}
          >
            {main}
          </div>
          {tiles > 0 ? (
            <div
              className={`grid min-h-0 shrink gap-2 ${tiles > 1 ? "grid-cols-2" : "mx-auto w-2/3 grid-cols-1"}`}
            >
              {side.map((participant) => (
                <div key={participant.identity} className="aspect-video">
                  {tile(participant, true)}
                </div>
              ))}
              {hidden > 0 ? (
                <div className="aspect-video">
                  <MoreTile count={hidden} />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      );
    }
    return (
      <div
        className={`flex size-full min-h-0 gap-2 ${phone ? "flex-col" : "flex-row"}`}
      >
        <div className="min-h-0 min-w-0 flex-1">{main}</div>
        {side.length > 0 ? (
          <div
            className={`grid shrink-0 gap-2 ${
              phone
                ? "h-24 auto-cols-[minmax(0,1fr)] grid-flow-col"
                : "w-62 auto-rows-[minmax(0,1fr)] content-center"
            }`}
          >
            {side.map((participant) => cell(participant, true))}
            {hidden > 0 ? <MoreTile count={hidden} /> : null}
          </div>
        ) : null}
      </div>
    );
  }

  if (people.length === 0) {
    return (
      <div className="flex size-full items-center justify-center text-sm text-(--muted)">
        No one else is on the call yet.
      </div>
    );
  }

  // Auto with just you and one other: they fill the stage, you float.
  const others = people.filter((participant) => participant !== local);
  if (
    layout === "auto" &&
    controller.seat === "live" &&
    others.length === 1 &&
    people.includes(local)
  ) {
    return (
      <div className="relative size-full min-h-0">
        <Cell>{tile(others[0]!)}</Cell>
        <div
          className={`absolute right-3 bottom-3 z-10 aspect-video overflow-hidden rounded-xl shadow-[0_8px_24px_rgb(0_0_0/0.45)] ${phone ? "w-28" : "w-60"}`}
        >
          {tile(local, true)}
        </div>
      </div>
    );
  }

  const limit = (layout === "tiled" ? TILED_LIMIT : TILE_LIMIT)[
    phone ? "phone" : "desktop"
  ];
  const overflow = people.length > limit;
  const shown = people.slice(0, overflow ? limit - 1 : limit);
  const count = shown.length + (overflow ? 1 : 0);
  return (
    <div
      className={`grid size-full min-h-0 auto-rows-[minmax(0,1fr)] gap-2 ${gridColumns(count, phone)}`}
    >
      {shown.map((participant) => cell(participant))}
      {overflow ? (
        <Cell>
          <MoreTile count={people.length - shown.length} />
        </Cell>
      ) : null}
    </div>
  );
}
