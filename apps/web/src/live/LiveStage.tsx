import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Track, type Participant, type VideoTrack } from "livekit-client";
import type { LiveModerateRequest } from "@veolms/contracts";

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
 * A steady order, as Meet keeps it: hosts, then you, then everyone else in
 * the order they joined. Talking never moves a tile; only someone talking
 * while off screen is brought into view (see `useStickyTiles`).
 */
export function orderParticipants(
  controller: LiveRoomController,
): Participant[] {
  const local = controller.room.localParticipant;
  const remotes = controller.remotes;
  const rank = (participant: Participant): number => {
    if (participantInfo(participant).role !== "participant") return 0;
    if (participant === local) return 1;
    return 2;
  };
  const everyone: Participant[] =
    controller.seat === "live" ? [local, ...remotes] : remotes;
  return everyone
    .map((participant, index) => ({ participant, index }))
    .sort(
      (a, b) =>
        rank(a.participant) - rank(b.participant) ||
        (a.participant.joinedAt?.getTime() ?? 0) -
          (b.participant.joinedAt?.getTime() ?? 0) ||
        a.index - b.index,
    )
    .map(({ participant }) => participant);
}

/** Space between tiles, in px (Tailwind gap-2). */
const GAP = 8;

/**
 * The tile size that fills the stage best: every column count is tried and
 * the one giving the biggest tiles wins, so 4 people on a wide screen sit
 * 2 × 2 or 4 × 1, whichever is larger, with no wide empty bands. Tiles are
 * 16:9 on a wide stage and squarer on a tall phone.
 */
function bestGrid(
  count: number,
  width: number,
  height: number,
): { columns: number; tileWidth: number; tileHeight: number } {
  const ratio = width >= height ? 16 / 9 : width / height > 0.62 ? 1 : 4 / 5;
  let best = { columns: 1, tileWidth: 0, tileHeight: 0 };
  if (count <= 0 || width <= 0 || height <= 0) return best;
  for (let columns = 1; columns <= count; columns += 1) {
    const rows = Math.ceil(count / columns);
    const byWidth = (width - GAP * (columns - 1)) / columns;
    const byHeight = ((height - GAP * (rows - 1)) / rows) * ratio;
    const tileWidth = Math.floor(Math.min(byWidth, byHeight));
    if (tileWidth > best.tileWidth) {
      best = { columns, tileWidth, tileHeight: Math.floor(tileWidth / ratio) };
    }
  }
  return best;
}

/** The element's inner size, kept current as the window or panels change. */
function useBoxSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      setSize((old) =>
        old.width === width && old.height === height ? old : { width, height },
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/**
 * Which people get a tile when there are more than fit. Once someone has a
 * tile they keep it, in the same place; someone off screen who starts
 * talking takes the place of the visible person quiet the longest (never a
 * host, never you). Nobody else moves.
 */
function useStickyTiles(people: Participant[], slots: number): Participant[] {
  const order = useRef<string[]>([]);
  const byId = new Map(people.map((person) => [person.identity, person]));
  // The earlier places of those still here; newcomers at the end, in order.
  const kept = order.current.filter((id) => byId.has(id));
  for (const person of people) {
    if (!kept.includes(person.identity)) kept.push(person.identity);
  }
  if (kept.length > slots) {
    const shown = kept.slice(0, slots);
    const hidden = kept.slice(slots);
    const fixed = (id: string) => {
      const person = byId.get(id)!;
      return person.isLocal || participantInfo(person).role !== "participant";
    };
    for (const id of [...hidden]) {
      if (!byId.get(id)!.isSpeaking) continue;
      let swap = -1;
      let quietSince = Infinity;
      shown.forEach((shownId, index) => {
        if (fixed(shownId)) return;
        const spoke = byId.get(shownId)!.lastSpokeAt?.getTime() ?? 0;
        if (spoke < quietSince) {
          quietSince = spoke;
          swap = index;
        }
      });
      if (swap < 0) break;
      const out = shown[swap]!;
      shown[swap] = id;
      hidden[hidden.indexOf(id)] = out;
    }
    kept.splice(0, kept.length, ...shown, ...hidden);
  }
  order.current = kept;
  return kept.map((id) => byId.get(id)!);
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
  onModerate,
}: {
  controller: LiveRoomController;
  phone: boolean;
  layout: LiveLayout;
  pinned: string | null;
  onPin: (identity: string | null) => void;
  onSendToWatching: (userId: string, name: string) => void;
  onRemove: (userId: string, name: string) => void;
  onModerate: (
    action: LiveModerateRequest["action"],
    target: { userId: string; name: string },
  ) => void;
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
        onModerate={onModerate}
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
            onShape={(ratio) =>
              // The same shape again is no change, so nothing renders for it.
              setShareShape((old) =>
                old?.sid === shareSid && old.ratio === ratio
                  ? old
                  : { sid: shareSid, ratio },
              )
            }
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
                : // No row taller than its 16:9 tile, so the tiles sit together
                  // in the middle of the column; many tiles shrink to fit.
                  "w-62 auto-rows-[minmax(0,calc(var(--spacing)*62*9/16))] content-center"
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
  return (
    <TileGrid
      people={people}
      limit={limit}
      tile={(participant) => tile(participant)}
    />
  );
}

/**
 * Everyone in even rows of equal tiles, as large as the stage allows, the
 * group centred with the same gap all round and a short last row centred
 * under the others. Places are kept while people talk.
 */
function TileGrid({
  people,
  limit,
  tile,
}: {
  people: Participant[];
  limit: number;
  tile: (participant: Participant) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const size = useBoxSize(box);
  const overflow = people.length > limit;
  const slots = overflow ? limit - 1 : limit;
  const ordered = useStickyTiles(people, slots);
  const shown = ordered.slice(0, slots);
  const count = shown.length + (overflow ? 1 : 0);
  const grid = bestGrid(count, size.width, size.height);
  const style = { width: grid.tileWidth, height: grid.tileHeight };
  // The row is exactly `columns` tiles wide, so wrapping never fits an
  // extra tile into a row and the rows stay even.
  const rowWidth = grid.columns * grid.tileWidth + (grid.columns - 1) * GAP;
  return (
    <div
      ref={box}
      className="flex size-full min-h-0 min-w-0 items-center justify-center overflow-hidden"
    >
      {grid.tileWidth > 0 ? (
        <div
          className="flex flex-wrap content-center justify-center gap-2"
          style={{ width: rowWidth }}
        >
          {shown.map((participant) => (
            <div key={participant.identity} className="shrink-0" style={style}>
              {tile(participant)}
            </div>
          ))}
          {overflow ? (
            <div className="shrink-0" style={style}>
              <MoreTile count={people.length - shown.length} />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
