import type { WorkshopTimelineItem } from "@veolms/contracts";
import type { Icon } from "@phosphor-icons/react";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { CreditCardIcon as CreditCard } from "@phosphor-icons/react/CreditCard";
import { GlobeIcon as Globe } from "@phosphor-icons/react/Globe";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { useEffect, useRef, type ReactNode } from "react";
import { useNavigate } from "react-router";

import { buttonClassName } from "../components/Button";
import {
  openRowLineClasses,
  PanelRowArrow,
  PanelRowButton,
} from "../components/PanelRowButton";
import { liveClassPath, openLiveClass } from "../live/liveClassLink";
import { backToCall, useOnCall } from "../live/onCallSignal";
import { CopyButton } from "../students/CopyButton";
import { absoluteClassUrl } from "./calendarLinks";
import { LivePicture } from "./LivePicture";
import { LiveStatus } from "./LiveStatus";
import { clock, dayName, liveStateOf, sessionAhead } from "./liveTimes";
import { formatWorkshopPrice } from "./workshopHelpers";

const line = "border-[color-mix(in_srgb,var(--text)_8%,transparent)]";
const count = (value: number) => value.toLocaleString("en-IN");

function audience(item: WorkshopTimelineItem): [Icon, string] {
  if (item.kind === "meeting")
    return item.linkAccess === "anyone"
      ? [Globe, "Anyone with the link"]
      : [LockSimple, "Invited people"];
  if (item.courseTitle) return [BookOpen, item.courseTitle];
  return item.priceMinor
    ? [
        CreditCard,
        `Paid, ${formatWorkshopPrice(item.priceMinor, item.currency)}`,
      ]
    : [Globe, "Everyone signed up"];
}

/** The page of a meeting's room or of a workshop, for its link. */
export function livePathOf(item: WorkshopTimelineItem): string {
  return item.kind === "meeting" && item.session
    ? liveClassPath(item.slug, item.session.id)
    : `/workshops/${item.slug}`;
}

interface RowsProps {
  now: number;
  viewerId: string | undefined;
  compact: boolean;
  openId: string | null;
  onOpen: (item: WorkshopTimelineItem) => void;
  onReveal: (row: HTMLElement | null) => void;
}

function LiveRow({
  item,
  now,
  viewerId,
  compact,
  openId,
  onOpen,
  onReveal,
}: RowsProps & { item: WorkshopTimelineItem }) {
  const navigate = useNavigate();
  const rowRef = useRef<HTMLLIElement>(null);
  const open = item.id === openId;
  useEffect(() => {
    if (open) onReveal(rowRef.current);
    // `compact`: the panel narrows the list, and its rows get taller.
  }, [open, compact, onReveal]);

  const state = liveStateOf(item, now);
  const over = state === "ended" || state === "cancelled";
  const ahead = sessionAhead(item, now);
  const session = over || state === "draft" ? item.session : ahead;
  const call = useOnCall();
  const onCall = Boolean(session) && session?.id === call?.sessionId;
  const [AudienceIcon, who] = audience(item);
  const by =
    item.kind === "meeting"
      ? `By ${item.host.userId === viewerId ? "you" : item.host.name.split(" ")[0]}`
      : "";

  // "Today", then the rest of the line in the plain weight.
  let day = "No day yet";
  let time = "";
  if (session) {
    const live = state === "live";
    day = live ? "Now" : dayName(session.startsAt, now);
    // A room can be opened before its time.
    if (!live || Date.parse(session.startsAt) <= now)
      time = `, ${live ? "since " : ""}${clock(session.startsAt)}`;
    if (!live && !compact && item.sessionCount > 1)
      time += `, ${item.sessionCount} days`;
  }

  let people: ReactNode = null;
  if (state === "ended" || state === "live")
    people = [<b key="n">{count(item.joinedCount)}</b>, " joined"];
  else if (state !== "draft")
    people = item.capacity
      ? [
          <b key="n">{count(item.registrationCount)}</b>,
          ` of ${count(item.capacity)} seats`,
        ]
      : [<b key="n">{count(item.invitedCount)}</b>, " invited"];

  const title = (
    <span
      className={`flex min-w-0 text-[0.96875rem]/[1.375rem] font-semibold ${over ? "text-(--text-secondary)" : "text-(--text)"}`}
    >
      <PanelRowButton open={open} onOpen={() => onOpen(item)}>
        <span className="line-clamp-2 text-left whitespace-normal [overflow-wrap:anywhere]">
          {item.title}
        </span>
      </PanelRowButton>
    </span>
  );
  const whose = (
    <span className="mt-0.5 flex min-w-0 items-center gap-3.5 text-sm/5 text-(--muted)">
      {by ? (
        <span className={compact ? "truncate" : "max-w-1/2 shrink-0 truncate"}>
          {by}
        </span>
      ) : null}
      {compact && by ? null : (
        <span className="flex min-w-0 items-center gap-1.5">
          <AudienceIcon size={15} aria-hidden="true" className="shrink-0" />
          <span className="truncate">{who}</span>
        </span>
      )}
    </span>
  );
  const lineClasses =
    "flex items-center gap-1.75 whitespace-nowrap [&_b]:font-semibold";
  const low = (
    <span
      className={`flex min-w-0 flex-wrap items-center gap-x-5 gap-y-0.5 text-sm/5 ${over ? "text-(--muted)" : "text-(--text-secondary) [&_b]:text-(--text)"} ${compact ? "mt-2.5 gap-y-1 text-[0.84375rem]/5" : "mt-1.25"}`}
    >
      <span
        className={`${lineClasses} ${compact ? "basis-full" : ""} ${session ? "" : "text-(--muted)"}`}
      >
        <CalendarBlank
          size={16}
          aria-hidden="true"
          className="shrink-0 text-(--muted)"
        />
        <span>
          {session ? <b>{day}</b> : day}
          {time}
        </span>
      </span>
      {people ? (
        <span className={lineClasses}>
          <Users
            size={16}
            aria-hidden="true"
            className="shrink-0 text-(--muted)"
          />
          <span>{people}</span>
        </span>
      ) : null}
      <span className={`${lineClasses} font-medium`}>
        <LiveStatus state={state} size={16} />
      </span>
    </span>
  );

  const path = livePathOf(item);
  // Above the row's own press area, and outside its picture and words.
  const action =
    state === "live" || state === "soon" ? (
      <button
        type="button"
        aria-label={`${onCall ? "Back to the call" : "Join"}: ${item.title}`}
        onClick={() =>
          onCall
            ? backToCall(item.slug, session!.id, (to) => void navigate(to))
            : // Our own room opens the class. A link elsewhere goes through the
              // workshop's page, which signs the person in and shows the passcode.
              session?.delivery === "live"
              ? openLiveClass(
                  liveClassPath(item.slug, session.id),
                  (to) => void navigate(to),
                )
              : void navigate(path)
        }
        className={buttonClassName({
          variant: "quiet",
          className: "relative z-1 rounded-[10px]! text-[0.84375rem]!",
        })}
      >
        {onCall ? (compact ? "Back" : "Back to call") : "Join"}
      </button>
    ) : over || state === "draft" ? null : (
      <CopyButton
        text={absoluteClassUrl(path)}
        label={`Copy the link of ${item.title}`}
        iconSize={18}
        className="z-1 grid size-10 shrink-0 place-items-center rounded-[10px] hover:bg-(--hover) pointer-coarse:size-11"
      >
        {null}
      </CopyButton>
    );

  const picture = (
    <span className={over ? "opacity-55" : undefined}>
      <LivePicture
        kind={item.kind}
        coverUrl={item.coverUrl}
        className={
          compact
            ? "w-28 rounded-[10px] max-[350px]:w-24"
            : "w-32 rounded-[10px]"
        }
      />
    </span>
  );

  return (
    <li
      ref={rowRef}
      data-open={open ? "" : undefined}
      className={`item-look relative border-b ${line} last:border-b-0 hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] data-open:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] ${openRowLineClasses}`}
    >
      {compact ? (
        <div className="px-3.5 py-3.5 max-[350px]:px-3">
          <div className="flex items-start gap-3">
            {picture}
            <div className="min-w-0 flex-1 self-center">
              {title}
              {whose}
            </div>
            {action}
          </div>
          {low}
        </div>
      ) : (
        <div className="flex items-center gap-5 px-5.5 py-3.5">
          {picture}
          <div className="min-w-0 flex-1">
            {title}
            {whose}
            {low}
          </div>
          {action}
          <PanelRowArrow />
        </div>
      )}
    </li>
  );
}

function ShowMore({
  left,
  loading,
  failed,
  onMore,
}: {
  left: number;
  loading: boolean;
  failed: boolean;
  onMore: () => void;
}) {
  return (
    <div className={`flex flex-col items-center gap-1 border-t p-3 ${line}`}>
      {failed ? (
        <p role="alert" className="m-0 text-xs text-(--muted)">
          The next ones could not be loaded.
        </p>
      ) : null}
      <button
        type="button"
        aria-disabled={loading || undefined}
        onClick={loading ? undefined : onMore}
        className={buttonClassName({ variant: "quiet" })}
      >
        {loading ? "Loading…" : `Show more (${count(left)} left)`}
      </button>
    </div>
  );
}

/** Meetings or workshops as one list by time, what is over at the end. */
export function LiveList({
  label,
  items,
  total,
  hasMore,
  loadingMore,
  moreFailed,
  onMore,
  ...rows
}: RowsProps & {
  label: string;
  items: WorkshopTimelineItem[];
  total: number;
  hasMore: boolean;
  loadingMore: boolean;
  moreFailed: boolean;
  onMore: () => void;
}) {
  return (
    <>
      <ul aria-label={label} className="m-0 list-none p-0">
        {items.map((item) => (
          <LiveRow key={item.id} item={item} {...rows} />
        ))}
      </ul>
      {hasMore ? (
        <ShowMore
          left={total - items.length}
          loading={loadingMore}
          failed={moreFailed}
          onMore={onMore}
        />
      ) : null}
    </>
  );
}

export function LiveListSkeleton({
  rows,
  compact,
}: {
  rows: number;
  compact: boolean;
}) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className={`flex items-center gap-5 border-b py-3.5 last:border-b-0 ${line} ${compact ? "px-3.5" : "px-5.5"}`}
        >
          <span
            className={`aspect-video shrink-0 animate-pulse rounded-[10px] bg-(--surface-strong) motion-reduce:animate-none ${compact ? "w-28 max-[350px]:w-24" : "w-32"}`}
          />
          <span className="grid flex-1 gap-2.5">
            <span className="h-4 w-1/2 animate-pulse rounded bg-(--surface-strong) motion-reduce:animate-none" />
            <span className="h-3.5 w-1/3 animate-pulse rounded bg-(--surface-strong) motion-reduce:animate-none" />
          </span>
        </div>
      ))}
    </div>
  );
}
