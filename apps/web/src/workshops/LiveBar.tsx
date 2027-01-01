import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import type { WorkshopHomeCard } from "@veolms/contracts";
import { useState } from "react";
import { useNavigate } from "react-router";

import { PageTopBar, PulsePill } from "../components/PageTopBar";
import { liveClassPath, openLiveClass } from "../live/liveClassLink";
import { backToCall, useOnCall, type OnCall } from "../live/onCallSignal";
import { useWorkshopHomeList } from "../services/workshops";
import {
  clock,
  clockSpan,
  dayName,
  daysAhead,
  liveStateOf,
  type LiveState,
} from "./liveTimes";
import { useNow } from "./useNow";
import { WorkshopHostAvatar } from "./WorkshopHostAvatar";

/** What was closed; kept apart from the bar on Home, which remembers its own. */
const CLOSED_KEY = "veolms:live-bar-closed";
const readClosed = () => {
  try {
    return window.localStorage.getItem(CLOSED_KEY);
  } catch {
    return null;
  }
};

/** As many as the arrows can sensibly step through. */
const MOST = 8;
const caretClasses =
  "size-8 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 text-(--muted) hover:bg-(--hover) hover:text-(--text)";
const buttonClasses =
  "inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.75 rounded-[11px] border-0 px-3.5 text-[0.84375rem]! font-semibold! whitespace-nowrap max-[780px]:h-10 max-[780px]:px-3";

const stateOf = (card: WorkshopHomeCard, now: number) =>
  liveStateOf(
    {
      status: "published",
      session: {
        state: card.state,
        delivery: card.delivery,
        startsAt: card.startsAt,
        endsAt: card.endsAt,
      },
    },
    now,
  );

/** "4:12", going on by the second. */
function Spent({ since }: { since: number }) {
  const seconds = Math.max(0, Math.floor((useNow(1000) - since) / 1000));
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return (
    <span className="tabular-nums">
      {hours ? `${hours}:${two(minutes)}` : minutes}:{two(seconds % 60)}
    </span>
  );
}

function Pill({
  card,
  state,
  call,
  compact,
  now,
}: {
  card: WorkshopHomeCard;
  state: LiveState;
  call: OnCall | null;
  compact: boolean;
  now: number;
}) {
  const box =
    "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[0.78125rem] font-semibold whitespace-nowrap";
  const green = "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  if (call)
    return (
      <span className={`${box} ${green}`}>
        <span className="size-1.5 animate-pulse rounded-full bg-current motion-reduce:animate-none" />
        On call <Spent since={call.since} />
      </span>
    );
  if (state === "live")
    return <PulsePill live>{compact ? "Live" : "Live now"}</PulsePill>;
  if (state === "soon") {
    const minutes = Math.round((Date.parse(card.startsAt) - now) / 60_000);
    return (
      <span className={`${box} ${green}`}>
        Starts in {Math.max(1, minutes)} min
      </span>
    );
  }
  const today = daysAhead(card.startsAt, now) === 0;
  const day = dayName(card.startsAt, now);
  return (
    <span
      className={`${box} bg-(--accent)/12 text-(--accent-ink,var(--accent))`}
    >
      {compact
        ? today
          ? clock(card.startsAt)
          : day.replace(/^\w{3} (?=\d)/u, "")
        : `${day} ${clock(card.startsAt)}`}
    </span>
  );
}

/**
 * What runs now or comes next, across the top of the staff's Live page: join
 * it, look at it in the panel, or go back to the call another tab is on.
 * Closed, it comes back when something about them changes.
 */
export function LiveBar({
  compact,
  onClosed,
  onOpen,
}: {
  compact: boolean;
  /** Its x was pressed, and is gone with it: the keyboard needs a place. */
  onClosed: () => void;
  /** Opens it in the side panel. */
  onOpen: (card: WorkshopHomeCard) => void;
}) {
  const navigate = useNavigate();
  const query = useWorkshopHomeList({ enabled: true });
  const now = useNow(15_000);
  const call = useOnCall();
  const isCall = (card: WorkshopHomeCard) => card.sessionId === call?.sessionId;
  const cards = (query.data?.items ?? [])
    .map((card) => ({ card, state: stateOf(card, now) }))
    .filter(({ card, state }) => state !== "ended" || isCall(card))
    .sort(
      (a, b) =>
        Number(isCall(b.card)) - Number(isCall(a.card)) ||
        // A room that runs, before one nobody has opened at its time.
        Number(b.card.state === "live") - Number(a.card.state === "live") ||
        Number(b.state === "live") - Number(a.state === "live") ||
        Date.parse(a.card.startsAt) - Date.parse(b.card.startsAt),
    )
    .slice(0, MOST);

  const all = cards.map(({ card }) => card);
  const key = cards
    .map(
      ({ card, state }) =>
        `${card.sessionId}:${card.startsAt}:${isCall(card) ? "call" : state === "upcoming" ? "" : "join"}`,
    )
    .sort()
    .join();
  // Both are for this plan only: a new one starts at the soonest, open.
  const [closed, setClosed] = useState(readClosed);
  const [picked, setPicked] = useState({ key, id: "" });
  const at = Math.max(
    0,
    picked.key === key
      ? all.findIndex(({ sessionId }) => sessionId === picked.id)
      : 0,
  );
  const shown = cards[at];
  if (!shown || closed === key) return null;
  const { card, state } = shown;
  const onCall = isCall(card) ? call : null;
  const joins = Boolean(onCall) || state === "live" || state === "soon";
  const step = (by: number) =>
    setPicked({
      key,
      id: all[(at + by + all.length) % all.length]!.sessionId,
    });
  const here = (path: string) => void navigate(path);
  const join = () => {
    if (onCall) backToCall(card.slug, card.sessionId, here);
    else if (card.delivery === "live")
      openLiveClass(liveClassPath(card.slug, card.sessionId), here);
    // A link elsewhere: its page signs the person in and shows the passcode.
    else here(`/workshops/${card.slug}`);
  };

  return (
    <section
      aria-label="On now or next"
      className="sticky top-[calc(-1*var(--application-page-block-start))] z-6 mx-[calc(-1*var(--application-page-inline-gutter))] -mt-(--application-page-block-start) mb-4 bg-(--surface) pt-(--application-page-inset-top) max-[780px]:static"
    >
      <PageTopBar
        live={state === "live"}
        onCall={Boolean(onCall)}
        onClose={() => {
          setClosed(key);
          onClosed();
          try {
            window.localStorage.setItem(CLOSED_KEY, key);
          } catch {
            // Closed for this visit only.
          }
        }}
      >
        <Pill
          card={card}
          state={state}
          call={onCall}
          compact={compact}
          now={now}
        />
        <button
          type="button"
          onClick={() => onOpen(card)}
          className="group flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2.5 border-0 bg-transparent p-0 text-left"
        >
          <span
            className={`min-w-0 font-semibold text-(--text) group-hover:underline ${compact ? "line-clamp-2 text-sm/4.5" : "truncate text-[0.96875rem]"}`}
          >
            {card.title}
          </span>
          {compact ? null : (
            <span className="flex max-w-3/5 shrink-0 items-center gap-1.75 text-[0.8125rem] text-(--muted)">
              <WorkshopHostAvatar
                name={card.hostName}
                avatarUrl={card.hostAvatarUrl}
                size={18}
              />
              <span className="min-w-0 truncate">
                {card.kind === "meeting" ? "Meeting" : card.hostName}
              </span>
              <span className="shrink-0">
                · {/* A room can be opened before its time. */}
                {state === "live" && Date.parse(card.startsAt) <= now
                  ? `started ${clock(card.startsAt)}`
                  : clockSpan(card.startsAt, card.endsAt)}
              </span>
            </span>
          )}
        </button>
        {all.length > 1 ? (
          <div className="flex shrink-0 items-center text-(--muted)">
            {compact ? null : (
              <>
                <button
                  type="button"
                  onClick={() => step(-1)}
                  aria-label="Previous one"
                  className={`inline-flex ${caretClasses}`}
                >
                  <CaretLeft size={15} weight="bold" aria-hidden="true" />
                </button>
                <span className="min-w-8 text-center text-[0.78125rem] font-semibold tabular-nums">
                  {at + 1}/{all.length}
                </span>
              </>
            )}
            <button
              type="button"
              onClick={() => step(1)}
              aria-label="Next one"
              className={`inline-flex ${caretClasses} pointer-coarse:size-10`}
            >
              <CaretRight size={15} weight="bold" aria-hidden="true" />
            </button>
          </div>
        ) : null}
        {joins ? (
          <button
            type="button"
            onClick={join}
            className={`${buttonClasses} bg-emerald-600 text-white hover:bg-emerald-700`}
          >
            <VideoCamera size={17} weight="fill" aria-hidden="true" />
            {onCall
              ? compact
                ? "Back"
                : "Back to call"
              : compact
                ? "Join"
                : "Join now"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onOpen(card)}
            className={`${buttonClasses} bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover)`}
          >
            Details
            {compact ? null : (
              <CaretRight size={14} weight="bold" aria-hidden="true" />
            )}
          </button>
        )}
      </PageTopBar>
    </section>
  );
}
