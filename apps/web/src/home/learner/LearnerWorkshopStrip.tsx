import { useState } from "react";
import { isOpenEndedSession, type WorkshopHomeCard } from "@veolms/contracts";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { XIcon as X } from "@phosphor-icons/react/X";

import { liveClassPath } from "../../live/liveClassLink";
import type { NavigateTo } from "../../routing/navigation";
import { useWorkshopHomeList } from "../../services/workshops";
import { WorkshopHostAvatar } from "../../workshops/WorkshopHostAvatar";
import { WorkshopJoinButton } from "../../workshops/WorkshopJoinButton";
import { useIsPhone } from "./useIsPhone";
import { formatCountdown, useNow } from "../../workshops/useNow";
import {
  browserTimeZone,
  formatSessionDay,
  formatSessionTime,
  formatTimeRange,
  formatWorkshopPrice,
  timeZoneShortName,
} from "../../workshops/workshopHelpers";

function dayKey(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(iso));
}

function joinableBy(card: WorkshopHomeCard): boolean {
  return (
    card.registered && (card.state === "live" || card.state === "join_open")
  );
}

/**
 * Closing the bar hides it until something changes: a new workshop, or
 * one of them opening for joining (the one moment it must not be missed).
 */
function dismissKey(cards: WorkshopHomeCard[]): string {
  return `veolms:workshop-strip:${cards
    .map((card) => `${card.sessionId}:${joinableBy(card) ? "join" : "soon"}`)
    .sort()
    .join(",")}`;
}

function readDismissed(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

/** The small label before the title: LIVE, Starting in 5 min, Today 7 PM… */
function StatusPill({
  card,
  timeZone,
  now,
  short,
}: {
  card: WorkshopHomeCard;
  timeZone: string;
  now: number;
  /** A phone: "Dec 24" instead of the whole date, room for the title. */
  short: boolean;
}) {
  if (card.state === "live") {
    return (
      <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md bg-rose-600 px-2 text-[11px] font-bold tracking-wider text-white uppercase">
        <span className="relative inline-flex size-1.5">
          <span className="absolute inset-0 animate-ping rounded-full bg-white opacity-70 motion-reduce:animate-none" />
          <span className="relative size-1.5 rounded-full bg-white" />
        </span>
        Live
      </span>
    );
  }
  const start = formatSessionTime(card.startsAt, timeZone);
  const today =
    dayKey(card.startsAt, timeZone) ===
    dayKey(new Date(now).toISOString(), timeZone);
  const day = short
    ? new Date(card.startsAt).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        timeZone,
      })
    : formatSessionDay(card.startsAt, timeZone);
  const label =
    card.state === "join_open"
      ? `Starts ${formatCountdown(card.startsAt, now)}`
      : today
        ? `Today ${start}`
        : `${day}, ${start}`;
  return (
    <span
      className={`inline-flex h-6 shrink-0 items-center rounded-md px-2 text-[12px] font-semibold whitespace-nowrap ${
        card.state === "join_open"
          ? "bg-emerald-500/15 text-emerald-500"
          : "bg-(--accent)/12 text-(--accent-ink,var(--accent))"
      }`}
    >
      {label}
    </span>
  );
}

/**
 * Join now when the learner is in and the class can be joined (our own
 * room opens the class; a meeting link goes through the workshop page,
 * which shows its passcode); else the workshop page, to register or read.
 */
function BarAction({
  card,
  href,
  onOpen,
  short,
}: {
  card: WorkshopHomeCard;
  href: string;
  /** A phone: "Join" instead of "Join now", room for the title. */
  short: boolean;
  onOpen: (event: React.MouseEvent) => void;
}) {
  const joinable = joinableBy(card);
  if (joinable && card.delivery === "live") {
    return (
      <div className="flex shrink-0">
        <WorkshopJoinButton
          workshopId={card.id}
          joinable={{ sessionId: card.sessionId, passcode: null }}
          size="sm"
          label={short ? "Join" : "Join now"}
          liveHref={liveClassPath(card.slug, card.sessionId)}
        />
      </div>
    );
  }
  return (
    <a
      href={href}
      onClick={onOpen}
      className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-semibold shadow-sm ${
        joinable
          ? "bg-emerald-600 text-white hover:bg-emerald-700"
          : "bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover)"
      }`}
    >
      {joinable
        ? short
          ? "Join"
          : "Join now"
        : card.registered
          ? "Details"
          : "View"}
      <ArrowRight size={13} weight="bold" />
    </a>
  );
}

/**
 * The learner's workshops and live classes as one slim bar across the top
 * of their home: close on the left, then what it is (LIVE, Starts in 5
 * min, Today 7 PM), the title, and Join now or View on the right. Theirs
 * and open ones, classes running now first; with more than one, arrows
 * step through them. A class a host starts early shows as LIVE within
 * half a minute. Closed, it stays closed until a new one comes or one
 * opens for joining.
 */
export function LearnerWorkshopStrip({
  enabled,
  onNavigatePage,
}: {
  enabled: boolean;
  onNavigatePage: NavigateTo;
}) {
  const query = useWorkshopHomeList({ enabled });
  const now = useNow(30_000);
  const phone = useIsPhone();
  const cards = query.data?.items ?? [];
  const timeZone = browserTimeZone();
  const key = dismissKey(cards);
  const [closedKey, setClosedKey] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  if (cards.length === 0 || closedKey === key || readDismissed(key)) {
    return null;
  }
  const at = Math.min(index, cards.length - 1);
  const card = cards[at]!;
  const href = `/workshops/${card.slug}`;
  const open = (event: React.MouseEvent) => {
    event.preventDefault();
    onNavigatePage(href);
  };
  const close = () => {
    setClosedKey(key);
    try {
      window.localStorage.setItem(key, "1");
    } catch {
      // Closed for this visit only.
    }
  };
  const step = (by: number) =>
    setIndex((at + by + cards.length) % cards.length);
  const meta =
    card.state === "live" && isOpenEndedSession(card.startsAt, card.endsAt)
      ? `started ${formatSessionTime(card.startsAt, timeZone)} ${timeZoneShortName(timeZone, new Date(card.startsAt))}`
      : card.state === "live"
        ? `ends ${formatSessionTime(card.endsAt, timeZone)} ${timeZoneShortName(timeZone, new Date(card.endsAt))}`
        : // The time it runs, not only the zone: "1:30 – 2:30 PM IST".
          formatTimeRange(card.startsAt, card.endsAt, timeZone);

  return (
    <section aria-label="Your workshops" className="w-full min-w-0">
      <div
        className={`flex h-13 min-w-0 items-center gap-2 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)] pr-2 pl-1.5 sm:gap-3 sm:pr-4 sm:pl-3 ${
          card.state === "live"
            ? "bg-[color-mix(in_srgb,#e11d48_10%,var(--surface))]"
            : "bg-[color-mix(in_srgb,var(--accent)_8%,var(--surface))]"
        }`}
      >
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="relative tap-area inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-(--muted) hover:bg-(--hover) hover:text-(--text)"
        >
          <X size={15} weight="bold" />
        </button>
        <StatusPill card={card} timeZone={timeZone} now={now} short={phone} />
        <a
          href={href}
          onClick={open}
          aria-live="polite"
          className="flex min-w-0 flex-1 items-center gap-2.5"
        >
          <span className="line-clamp-2 text-[13px] leading-tight font-semibold text-(--text) hover:underline sm:line-clamp-1 sm:text-base">
            {card.title}
          </span>
          <span className="hidden min-w-0 shrink items-center gap-1.5 text-[13px] text-(--muted) md:inline-flex">
            <WorkshopHostAvatar
              name={card.hostName}
              avatarUrl={card.hostAvatarUrl}
              size={18}
            />
            <span className="truncate">
              {card.kind === "meeting" ? "Meeting" : card.hostName} · {meta}
              {!card.registered && card.priceMinor
                ? ` · ${formatWorkshopPrice(card.priceMinor, card.currency)}`
                : ""}
            </span>
          </span>
        </a>
        {cards.length > 1 ? (
          <div className="flex shrink-0 items-center text-(--muted)">
            <button
              type="button"
              onClick={() => step(-1)}
              aria-label="Previous workshop"
              className="hidden sm:inline-flex size-7 cursor-pointer items-center justify-center rounded-md hover:bg-(--hover) hover:text-(--text)"
            >
              <CaretLeft size={14} weight="bold" />
            </button>
            <span className="hidden min-w-8 text-center text-[12px] font-semibold tabular-nums sm:inline">
              {at + 1}/{cards.length}
            </span>
            <button
              type="button"
              onClick={() => step(1)}
              aria-label="Next workshop"
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md hover:bg-(--hover) hover:text-(--text)"
            >
              <CaretRight size={14} weight="bold" />
            </button>
          </div>
        ) : null}
        <BarAction card={card} href={href} onOpen={open} short={phone} />
      </div>
    </section>
  );
}

/**
 * The same bar at the top of a padded staff page (Home dashboard,
 * Workshops): it reaches out over the page's padding so it runs edge to
 * edge across the top, as on the learner's home. Nothing when there is
 * no class or meeting to show.
 */
export function PageTopWorkshopStrip({
  onNavigatePage,
  className = "",
}: {
  onNavigatePage: NavigateTo;
  /** Space below the bar, where the page has no gap of its own. */
  className?: string;
}) {
  return (
    <div
      className={`-mx-(--application-page-inline-gutter) -mt-(--application-page-block-start) pt-(--application-page-inset-top) empty:hidden ${className}`}
    >
      <LearnerWorkshopStrip enabled onNavigatePage={onNavigatePage} />
    </div>
  );
}
