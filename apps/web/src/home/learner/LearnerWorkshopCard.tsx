import { useState } from "react";
import type { WorkshopHomeCard } from "@veolms/contracts";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { VideoConferenceIcon as VideoConference } from "@phosphor-icons/react/VideoConference";
import { XIcon as X } from "@phosphor-icons/react/X";
import type { NavigateTo } from "../../routing/navigation";
import { useWorkshopHomeCard } from "../../services/workshops";
import {
  browserTimeZone,
  formatSessionDay,
  formatSessionTime,
  formatWorkshopPrice,
  timeZoneShortName,
} from "../../workshops/workshopHelpers";

function headline(card: WorkshopHomeCard): string {
  if (card.state === "live") return "Live now";
  if (card.state === "join_open") return "Starting in a few minutes";
  return card.registered ? "Your next workshop" : "Upcoming workshop";
}

/**
 * A closed banner stays closed for that session until it can be joined:
 * then it comes back once with Join now, the one moment it must not miss.
 */
function dismissKey(card: WorkshopHomeCard, joinable: boolean): string {
  return `veolms:workshop-banner:${card.slug}:${card.startsAt}:${joinable ? "join" : "soon"}`;
}

function readDismissed(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

/**
 * The learner's next workshop as a small banner at the top of their home,
 * in the look of the app's notices, with a close button. Learners have no
 * Workshops menu: this banner, the invitation email and the calendar entry
 * are how they find a workshop. Nothing when there is nothing upcoming.
 */
export function LearnerWorkshopCard({
  enabled,
  onNavigatePage,
}: {
  enabled: boolean;
  onNavigatePage: NavigateTo;
}) {
  const query = useWorkshopHomeCard({ enabled });
  const card = query.data;
  const joinable = Boolean(
    card?.registered && card.state !== "upcoming" && card.state !== "ended",
  );
  const key = card ? dismissKey(card, joinable) : "";
  const [closedKey, setClosedKey] = useState<string | null>(null);
  if (!card || closedKey === key || readDismissed(key)) return null;

  const timeZone = browserTimeZone();
  const href = `/workshops/${card.slug}`;
  const close = () => {
    setClosedKey(key);
    try {
      window.localStorage.setItem(key, "1");
    } catch {
      // Closed for this visit only.
    }
  };

  return (
    <section
      aria-labelledby="learner-home-workshop"
      className="mx-auto w-full max-w-2xl min-w-0"
    >
      <div className="relative flex items-center gap-3.5 overflow-hidden rounded-2xl border border-[color-mix(in_srgb,var(--text)_14%,transparent)] bg-[color-mix(in_srgb,var(--surface)_92%,transparent)] py-3 pr-2.5 pl-3.5 shadow-[0_10px_30px_-8px_rgba(0,0,0,0.35)] backdrop-blur-md">
        <span
          aria-hidden="true"
          className={`absolute inset-y-0 left-0 w-1 ${
            joinable ? "bg-emerald-500" : "bg-(--accent)"
          }`}
        />
        <span
          className={`relative ml-1 flex size-11 shrink-0 items-center justify-center rounded-xl ${
            card.state === "live"
              ? "bg-rose-500/15 text-rose-500"
              : joinable
                ? "bg-emerald-500/15 text-emerald-600"
                : "bg-(--accent)/12 text-(--accent)"
          }`}
        >
          <VideoConference size={22} weight="duotone" />
          {card.state === "live" ? (
            <span className="absolute -top-0.5 -right-0.5 inline-flex size-3">
              <span className="absolute inset-0 animate-ping rounded-full bg-rose-500 opacity-60" />
              <span className="relative size-3 rounded-full border-2 border-(--surface) bg-rose-500" />
            </span>
          ) : null}
        </span>
        <a
          href={href}
          onClick={(event) => {
            event.preventDefault();
            onNavigatePage(href);
          }}
          className="min-w-0 flex-1"
        >
          <p
            id="learner-home-workshop"
            className={`text-[11px] font-bold uppercase tracking-wider ${
              card.state === "live"
                ? "text-rose-500"
                : joinable
                  ? "text-emerald-600"
                  : "text-(--muted)"
            }`}
          >
            {headline(card)}
          </p>
          <p className="truncate text-[15px] font-semibold text-(--text)">
            {card.title}
          </p>
          <p className="truncate text-[12.5px] text-(--muted)">
            {formatSessionDay(card.startsAt, timeZone)} ·{" "}
            {formatSessionTime(card.startsAt, timeZone)} –{" "}
            {formatSessionTime(card.endsAt, timeZone)}{" "}
            {timeZoneShortName(timeZone, new Date(card.startsAt))}
            {!card.registered && card.priceMinor
              ? ` · ${formatWorkshopPrice(card.priceMinor, card.currency)}`
              : ""}
          </p>
        </a>
        <a
          href={href}
          onClick={(event) => {
            event.preventDefault();
            onNavigatePage(href);
          }}
          className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-semibold shadow-sm ${
            joinable
              ? "bg-emerald-600 text-white"
              : "bg-(--accent) text-(--on-accent)"
          }`}
        >
          {joinable ? "Join now" : "Details"}
          <ArrowRight size={14} weight="bold" />
        </a>
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-(--muted) hover:bg-(--hover) hover:text-(--text)"
        >
          <X size={14} weight="bold" />
        </button>
      </div>
    </section>
  );
}
