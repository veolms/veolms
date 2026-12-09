import { useMemo, useState } from "react";
import type {
  WorkshopPublicListItem,
  WorkshopStandingsResponse,
} from "@veolms/contracts";
import { CalendarCheckIcon as CalendarCheck } from "@phosphor-icons/react/CalendarCheck";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CrownSimpleIcon as CrownSimple } from "@phosphor-icons/react/CrownSimple";
import { PlayCircleIcon as PlayCircle } from "@phosphor-icons/react/PlayCircle";
import { VideoConferenceIcon as VideoConference } from "@phosphor-icons/react/VideoConference";
import { AccentGlow } from "../components/AccentGlow";
import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { liveClassPath } from "../live/liveClassLink";
import type { NavigateTo } from "../routing/navigation";
import { useCurrentUser } from "../services/auth";
import {
  useMyMeetings,
  useWorkshopStandings,
  useWorkshopsPublic,
} from "../services/workshops";
import { useAuthStore } from "../store/auth.store";
import {
  LIVE_PAGE_CLASS,
  ListCardHeader,
  LiveKindTabs,
  LivePageHeader,
  SegmentTabs,
  type LiveKind,
} from "./LivePageParts";
import { WorkshopHostAvatar } from "./WorkshopHostAvatar";
import { WorkshopJoinButton } from "./WorkshopJoinButton";
import {
  browserTimeZone,
  formatSessionTime,
  formatWorkshopPrice,
  surfaceClass,
  timeZoneShortName,
} from "./workshopHelpers";
import { formatCountdown, JOIN_OPENS_MS, useNow } from "./useNow";

export const WORKSHOPS_PATH = "/workshops";

export interface WorkshopsPageProps {
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}

type Standing = WorkshopStandingsResponse["items"][number] | undefined;

/** The half of the page last looked at, so coming back keeps it. */
const KIND_KEY = "veolms.live.kind";

function storedKind(): LiveKind | null {
  try {
    const value = sessionStorage.getItem(KIND_KEY);
    return value === "meetings" || value === "workshops" ? value : null;
  } catch {
    return null;
  }
}

function dayParts(iso: string, timeZone: string) {
  const date = new Date(iso);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-IN", { ...options, timeZone }).format(date);
  return {
    day: part({ day: "numeric" }),
    month: part({ month: "short" }),
    weekday: part({ weekday: "short" }),
  };
}

/** Today, Tomorrow, This week, Later: the agenda's groups. */
function groupOf(iso: string, now: number, timeZone: string): string {
  const key = (value: number) =>
    new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(value));
  const day = key(new Date(iso).getTime());
  if (day <= key(now)) return "Today";
  if (day === key(now + 86_400_000)) return "Tomorrow";
  if (new Date(iso).getTime() - now < 7 * 86_400_000) return "This week";
  return "Later";
}

/** Whether the item can be joined now: live, or about to start. */
function joinOpen(item: WorkshopPublicListItem, now: number): boolean {
  if (!item.nextSessionId || !item.nextSessionAt) return false;
  if (item.state === "live") return true;
  const ends = item.nextSessionEndsAt
    ? new Date(item.nextSessionEndsAt).getTime()
    : Infinity;
  return (
    new Date(item.nextSessionAt).getTime() - now <= JOIN_OPENS_MS && ends > now
  );
}

function DateBlock({
  iso,
  timeZone,
  live,
  large,
}: {
  iso: string;
  timeZone: string;
  live?: boolean;
  large?: boolean;
}) {
  const parts = dayParts(iso, timeZone);
  return (
    <div
      className={`flex shrink-0 flex-col items-center justify-center rounded-xl border ${
        large ? "w-16 py-2 sm:w-18" : "w-13 py-1.5"
      } ${
        live
          ? "border-emerald-500/40 bg-emerald-500/10"
          : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_80%,var(--surface))]"
      }`}
      aria-hidden="true"
    >
      <span
        className={`text-[10px] font-semibold uppercase tracking-wide ${
          live ? "text-emerald-600 dark:text-emerald-400" : "text-(--muted)"
        }`}
      >
        {parts.weekday}
      </span>
      <span
        className={`font-bold leading-tight text-(--text) ${large ? "text-2xl" : "text-lg"}`}
      >
        {parts.day}
      </span>
      <span className="text-[11px] text-(--muted)">{parts.month}</span>
    </div>
  );
}

function LivePill() {
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-rose-500/12 px-2.5 text-[11px] font-bold tracking-wide text-rose-600 uppercase dark:text-rose-400">
      <span className="relative inline-flex size-1.5">
        <span className="absolute inset-0 animate-ping rounded-full bg-rose-500 opacity-60" />
        <span className="relative size-1.5 rounded-full bg-rose-500" />
      </span>
      Live now
    </span>
  );
}

const chip =
  "inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold";

/** Where the person stands with it, as one short label. */
function StandingBadge({
  workshop,
  standing,
  userId,
}: {
  workshop: WorkshopPublicListItem;
  standing: Standing;
  userId: string | undefined;
}) {
  if (workshop.kind === "meeting") {
    return workshop.host.userId === userId ? (
      <span className={`${chip} bg-(--accent)/12 text-(--accent)`}>
        <CrownSimple size={12} weight="fill" />
        You host
      </span>
    ) : (
      <span
        className={`${chip} bg-emerald-500/12 text-emerald-600 dark:text-emerald-400`}
      >
        <CalendarCheck size={12} weight="bold" />
        Invited
      </span>
    );
  }
  if (standing?.attending) {
    return (
      <span
        className={`${chip} bg-emerald-500/12 text-emerald-600 dark:text-emerald-400`}
      >
        <CalendarCheck size={12} weight="bold" />
        You&apos;re in
      </span>
    );
  }
  if (standing?.declined) {
    return (
      <span className={`${chip} bg-(--canvas) text-(--muted)`}>Not going</span>
    );
  }
  if (workshop.courseId) {
    return (
      <span
        className={`${chip} max-w-48 truncate bg-(--canvas) text-(--muted)`}
      >
        {workshop.courseTitle ? `For ${workshop.courseTitle}` : "Course only"}
      </span>
    );
  }
  if (workshop.priceMinor) {
    return (
      <span className={`${chip} bg-(--accent)/12 text-(--accent)`}>
        {formatWorkshopPrice(workshop.priceMinor, workshop.currency)}
      </span>
    );
  }
  return null;
}

/**
 * The Live page for team members and learners: their meetings (hosted or
 * invited to) and the academy's workshops, each with the one coming up
 * next on top and the rest as an agenda grouped by day.
 */
export function WorkshopsPage({ onNavigatePage }: WorkshopsPageProps) {
  const { data: authUser, isFetched } = useCurrentUser();
  const storeUser = useAuthStore((state) => state.user);
  const user = isFetched ? authUser : storeUser;
  const signedIn = Boolean(user);
  const workshops = useWorkshopsPublic();
  const meetings = useMyMeetings({ enabled: signedIn });
  const standings = useWorkshopStandings({ enabled: signedIn });
  const [chosenKind, setChosenKind] = useState<LiveKind | null>(storedKind);
  const [when, setWhen] = useState<"upcoming" | "past">("upcoming");
  const now = useNow();
  const timeZone = browserTimeZone();

  const meetingsUpcoming = meetings.data?.upcoming ?? [];
  // Meetings first when one is coming up; else the workshops.
  const kind: LiveKind = !signedIn
    ? "workshops"
    : (chosenKind ?? (meetingsUpcoming.length > 0 ? "meetings" : "workshops"));
  const chooseKind = (next: LiveKind) => {
    setChosenKind(next);
    setWhen("upcoming");
    try {
      sessionStorage.setItem(KIND_KEY, next);
    } catch {
      // Private mode: the choice just isn't kept.
    }
  };

  const standingOf = useMemo(() => {
    const map = new Map(
      (standings.data?.items ?? []).map((item) => [item.workshopId, item]),
    );
    return (id: string): Standing => map.get(id);
  }, [standings.data]);

  const source = kind === "meetings" ? meetings : workshops;
  const upcoming = source.data?.upcoming ?? [];
  const past = source.data?.past ?? [];
  const isIn = (item: WorkshopPublicListItem) =>
    item.kind === "meeting" || Boolean(standingOf(item.id)?.attending);
  // The hero: the next one the person is in, else the next of all.
  const featured = upcoming.find(isIn) ?? upcoming[0];
  const rest = upcoming.filter((item) => item.id !== featured?.id);

  const groups = useMemo(() => {
    const map = new Map<string, WorkshopPublicListItem[]>();
    for (const item of rest) {
      const group = item.nextSessionAt
        ? groupOf(item.nextSessionAt, now, timeZone)
        : "Later";
      map.set(group, [...(map.get(group) ?? []), item]);
    }
    return [...map.entries()];
  }, [rest, now, timeZone]);

  const open = (item: WorkshopPublicListItem) =>
    onNavigatePage?.(`${WORKSHOPS_PATH}/${item.slug}`);

  const loading = workshops.isLoading || (signedIn && meetings.isLoading);
  const noun = kind === "meetings" ? "meeting" : "workshop";

  return (
    <main className={LIVE_PAGE_CLASS} aria-labelledby="live-page-title">
      <LivePageHeader
        id="live-page-title"
        title="Live"
        description={
          signedIn
            ? "Your meetings and the academy's workshops. They're in your calendar, and you join them from here."
            : "Live workshops with the instructors. Join one and it goes in your calendar."
        }
      />

      {signedIn ? (
        <LiveKindTabs
          value={kind}
          onChange={chooseKind}
          meetings={meetings.data ? meetingsUpcoming.length : undefined}
          workshops={workshops.data?.upcoming.length}
        />
      ) : null}

      {loading ? (
        <CenteredLoadingSpinner label="Loading" className="min-h-52 py-24" />
      ) : (
        <>
          {featured ? (
            <FeaturedCard
              item={featured}
              standing={standingOf(featured.id)}
              userId={user?.id}
              isIn={isIn(featured)}
              now={now}
              timeZone={timeZone}
              onOpen={() => open(featured)}
            />
          ) : null}

          <section
            className={surfaceClass}
            aria-label={kind === "meetings" ? "Your meetings" : "Workshops"}
          >
            <ListCardHeader
              title={kind === "meetings" ? "Your meetings" : "Workshops"}
              description={
                kind === "meetings"
                  ? "Meetings you host or were invited to."
                  : "Live classes from the instructors."
              }
            />
            <div className="mt-4 px-3 pb-3 sm:px-7 sm:pb-4">
              <SegmentTabs
                label={`Upcoming or past ${noun}s`}
                value={when}
                onChange={setWhen}
                tabs={[
                  {
                    id: "upcoming",
                    label: featured ? "Also coming up" : "Upcoming",
                    count: rest.length,
                  },
                  { id: "past", label: "Past", count: past.length },
                ]}
              />
            </div>

            {when === "upcoming" ? (
              rest.length === 0 ? (
                <EmptyState
                  title={
                    featured
                      ? "Nothing else coming up"
                      : kind === "meetings"
                        ? "No meetings yet"
                        : "No workshops scheduled"
                  }
                  text={
                    kind === "meetings"
                      ? "When someone invites you to a meeting, it shows here and in your calendar."
                      : "New workshops show here and in your calendar."
                  }
                />
              ) : (
                groups.map(([group, items]) => (
                  <div key={group}>
                    <p className="m-0 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-3 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-(--muted) sm:px-7">
                      {group}
                    </p>
                    <ul className="m-0 grid list-none p-0">
                      {items.map((item) => (
                        <AgendaRow
                          key={item.id}
                          item={item}
                          standing={standingOf(item.id)}
                          userId={user?.id}
                          isIn={isIn(item)}
                          now={now}
                          timeZone={timeZone}
                          onOpen={() => open(item)}
                        />
                      ))}
                    </ul>
                  </div>
                ))
              )
            ) : past.length === 0 ? (
              <EmptyState
                title={`No past ${noun}s`}
                text={
                  kind === "meetings"
                    ? "Meetings you were in show here once they end."
                    : "Past workshops and their recordings show here."
                }
              />
            ) : (
              <ul className="m-0 grid list-none border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] p-0">
                {past.map((item) => (
                  <AgendaRow
                    key={item.id}
                    item={item}
                    standing={standingOf(item.id)}
                    userId={user?.id}
                    isIn={isIn(item)}
                    now={now}
                    timeZone={timeZone}
                    past
                    onOpen={() => open(item)}
                  />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="grid place-items-center border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] p-6 text-center sm:p-12">
      <span className="flex size-10 items-center justify-center rounded-xl bg-(--accent)/10 text-(--accent) sm:size-11">
        <VideoConference size={22} weight="bold" />
      </span>
      <h3 className="mt-3 text-sm font-semibold">{title}</h3>
      <p className="mt-1 max-w-sm text-xs leading-5 text-(--muted)">{text}</p>
    </div>
  );
}

function JoinAction({
  item,
  size,
  now,
}: {
  item: WorkshopPublicListItem;
  size: "sm" | "md";
  now: number;
}) {
  const started =
    item.state === "live" ||
    (item.nextSessionAt !== null &&
      new Date(item.nextSessionAt).getTime() <= now);
  return (
    <WorkshopJoinButton
      workshopId={item.id}
      joinable={{ sessionId: item.nextSessionId!, passcode: null }}
      size={size}
      label={started ? "Join now" : "Join"}
      {...(item.kind === "meeting"
        ? { liveHref: liveClassPath(item.slug, item.nextSessionId!) }
        : {})}
    />
  );
}

/** The next one, large, with the action that matters now. */
function FeaturedCard({
  item,
  standing,
  userId,
  isIn,
  now,
  timeZone,
  onOpen,
}: {
  item: WorkshopPublicListItem;
  standing: Standing;
  userId: string | undefined;
  isIn: boolean;
  now: number;
  timeZone: string;
  onOpen: () => void;
}) {
  const startsAt = item.nextSessionAt;
  const live = item.state === "live";
  const canJoin = isIn && joinOpen(item, now);
  const label =
    item.kind === "meeting"
      ? live
        ? "Meeting in progress"
        : "Your next meeting"
      : isIn
        ? "Your next workshop"
        : "Coming up";

  return (
    <section
      aria-labelledby="live-featured"
      className={`${surfaceClass} relative isolate flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:gap-5 sm:p-6 ${
        live ? "ring-1 ring-emerald-500/40" : ""
      }`}
    >
      <AccentGlow className="opacity-70" />
      <div className="flex min-w-0 flex-1 items-center gap-4">
        {startsAt ? (
          <DateBlock iso={startsAt} timeZone={timeZone} live={live} large />
        ) : null}
        <button
          type="button"
          onClick={onOpen}
          className="min-w-0 flex-1 cursor-pointer text-left"
        >
          <span className="flex flex-wrap items-center gap-2">
            {live ? <LivePill /> : null}
            <span className="text-[11px] font-bold uppercase tracking-wider text-(--muted)">
              {label}
            </span>
          </span>
          <h2
            id="live-featured"
            className="m-0 mt-1 truncate text-lg font-bold tracking-tight text-(--text) sm:text-xl"
          >
            {item.title}
          </h2>
          {startsAt ? (
            <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-(--muted)">
              <span className="inline-flex items-center gap-1.5">
                <WorkshopHostAvatar
                  name={item.host.name}
                  avatarUrl={item.host.avatarUrl}
                  size={18}
                />
                {item.host.name}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {formatSessionTime(startsAt, timeZone)}
                {item.nextSessionEndsAt
                  ? ` – ${formatSessionTime(item.nextSessionEndsAt, timeZone)}`
                  : ""}{" "}
                {timeZoneShortName(timeZone, new Date(startsAt))}
              </span>
              {!live ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-(--text)">
                    {formatCountdown(startsAt, now) === "now"
                      ? "Starting now"
                      : `Starts ${formatCountdown(startsAt, now)}`}
                  </span>
                </>
              ) : null}
            </span>
          ) : null}
        </button>
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:justify-end">
        {canJoin ? (
          <JoinAction item={item} size="md" now={now} />
        ) : (
          <>
            <StandingBadge
              workshop={item}
              standing={standing}
              userId={userId}
            />
            <Button onClick={onOpen} variant="quiet">
              Details
              <CaretRight size={14} weight="bold" />
            </Button>
          </>
        )}
      </div>
    </section>
  );
}

function AgendaRow({
  item,
  standing,
  userId,
  isIn,
  now,
  timeZone,
  past,
  onOpen,
}: {
  item: WorkshopPublicListItem;
  standing: Standing;
  userId: string | undefined;
  isIn: boolean;
  now: number;
  timeZone: string;
  past?: boolean;
  onOpen: () => void;
}) {
  const at = item.nextSessionAt ?? item.lastSessionEndsAt;
  const canJoin = !past && isIn && joinOpen(item, now);
  return (
    <li className="flex items-center gap-3 px-3 py-3 transition-colors hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] sm:gap-4 sm:px-7">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left sm:gap-4"
      >
        {at ? (
          <DateBlock
            iso={at}
            timeZone={timeZone}
            live={item.state === "live"}
          />
        ) : null}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold text-(--text) sm:text-[15px]">
              {item.title}
            </span>
            {item.state === "live" ? <LivePill /> : null}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-(--muted)">
            <WorkshopHostAvatar
              name={item.host.name}
              avatarUrl={item.host.avatarUrl}
              size={16}
            />
            <span className="truncate">
              {item.host.name}
              {" · "}
              {at && !past
                ? `${formatSessionTime(at, timeZone)} ${timeZoneShortName(timeZone, new Date(at))}`
                : "Ended"}
              {item.sessionCount > 1 ? ` · ${item.sessionCount} sessions` : ""}
            </span>
          </span>
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-2">
        {canJoin ? (
          <JoinAction item={item} size="sm" now={now} />
        ) : past ? (
          <button
            type="button"
            onClick={onOpen}
            className="inline-flex cursor-pointer items-center gap-1 text-[12px] font-semibold text-(--accent)"
          >
            <PlayCircle size={15} weight="fill" />
            Open
          </button>
        ) : (
          <span className="hidden sm:inline-flex">
            <StandingBadge
              workshop={item}
              standing={standing}
              userId={userId}
            />
          </span>
        )}
        {!canJoin ? (
          <CaretRight
            size={14}
            weight="bold"
            className="hidden text-(--muted) sm:block"
            aria-hidden="true"
          />
        ) : null}
      </div>
    </li>
  );
}
