import { Track, type Participant, type VideoTrack } from "livekit-client";

import { participantInfo, type LiveRoomController } from "./liveRoomController";
import { LiveTile, LiveTrackVideo } from "./LiveTile";

/** Video tiles shown at once (prd-v2/02 §6: video cap for bandwidth). */
const TILE_LIMIT = { desktop: 9, phone: 4 } as const;
const SIDE_TILES = { desktop: 4, phone: 2 } as const;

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

function gridColumns(count: number, phone: boolean): string {
  if (phone) return count <= 2 ? "grid-cols-1" : "grid-cols-2";
  if (count <= 1) return "grid-cols-1";
  if (count <= 4) return "grid-cols-2";
  return "grid-cols-3";
}

function MoreTile({ count }: { count: number }) {
  return (
    <div className="flex size-full min-h-0 items-center justify-center rounded-xl bg-[#2a2c30] text-sm font-semibold text-white/80">
      {count} more
    </div>
  );
}

/**
 * Meet's Auto layout: someone presenting fills the stage with a column of
 * tiles beside it (below it on a phone); otherwise a grid of up to 9
 * tiles (4 on a phone), the rest summed up in a "N more" tile.
 */
export function LiveStage({
  controller,
  phone,
  onSendToWatching,
  onRemove,
}: {
  controller: LiveRoomController;
  phone: boolean;
  onSendToWatching: (userId: string, name: string) => void;
  onRemove: (userId: string, name: string) => void;
}) {
  const people = orderParticipants(controller);
  const handOrder = new Map(
    [...controller.hands.values()]
      .sort((a, b) => a.at - b.at)
      .map((hand, index) => [hand.userId, index + 1]),
  );
  // Each tile keeps 16:9 inside its grid cell, as large as the cell allows.
  const tile = (participant: Participant) => (
    <div
      key={participant.identity}
      className="flex min-h-0 min-w-0 items-center justify-center [container-type:size]"
    >
      <div className="aspect-video w-[min(100cqw,calc(100cqh*16/9))]">
        <LiveTile
          controller={controller}
          participant={participant}
          handOrder={handOrder.get(participantInfo(participant).userId) ?? null}
          onSendToWatching={onSendToWatching}
          onRemove={onRemove}
        />
      </div>
    </div>
  );

  const presenter = controller.presenter;
  const share = presenter?.getTrackPublication(Track.Source.ScreenShare);
  const shareTrack = share?.track as VideoTrack | undefined;
  if (presenter && shareTrack) {
    const side = SIDE_TILES[phone ? "phone" : "desktop"];
    const shown = people.slice(0, side);
    const hidden = people.length - shown.length;
    const isSelf = presenter === controller.room.localParticipant;
    return (
      <div
        className={`flex size-full min-h-0 gap-2 ${phone ? "flex-col" : "flex-row"}`}
      >
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl bg-black">
          {isSelf ? (
            <div className="flex size-full flex-col items-center justify-center gap-2 px-6 text-center text-white">
              <p className="m-0 text-base font-semibold">You are presenting</p>
              <p className="m-0 text-sm text-white/70">
                Everyone sees your screen. Stop from the bar below.
              </p>
            </div>
          ) : (
            <LiveTrackVideo track={shareTrack} fit="contain" />
          )}
          <span className="absolute top-2 left-2 rounded-full bg-black/60 px-2.5 py-1 text-[12px] font-medium text-white">
            {isSelf ? "You" : presenter.name || "Someone"} · presenting
          </span>
        </div>
        {shown.length > 0 ? (
          <div
            className={`grid shrink-0 gap-2 ${
              phone
                ? "h-28 auto-cols-[minmax(0,1fr)] grid-flow-col"
                : "w-60 auto-rows-[minmax(0,1fr)]"
            }`}
          >
            {shown.map(tile)}
            {hidden > 0 ? <MoreTile count={hidden} /> : null}
          </div>
        ) : null}
      </div>
    );
  }

  const limit = TILE_LIMIT[phone ? "phone" : "desktop"];
  const overflow = people.length > limit;
  const shown = people.slice(0, overflow ? limit - 1 : limit);
  const count = shown.length + (overflow ? 1 : 0);
  if (count === 0) {
    return (
      <div className="flex size-full items-center justify-center text-sm text-white/70">
        No one else is on the call yet.
      </div>
    );
  }
  return (
    <div
      className={`grid size-full min-h-0 auto-rows-[minmax(0,1fr)] gap-2 ${gridColumns(count, phone)}`}
    >
      {shown.map(tile)}
      {overflow ? <MoreTile count={people.length - shown.length} /> : null}
    </div>
  );
}
