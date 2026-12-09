import { useMemo, useState } from "react";
import type {
  WorkshopPublicListItem,
  WorkshopStandingsResponse,
} from "@veolms/contracts";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { VideoConferenceIcon as VideoConference } from "@phosphor-icons/react/VideoConference";
import { XIcon as X } from "@phosphor-icons/react/X";
import { PageTopWorkshopStrip } from "../home/learner/LearnerWorkshopStrip";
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
import { CoverThumb, WorkshopsListLoadingRows } from "./WorkshopsAdminList";
import { WorkshopJoinButton } from "./WorkshopJoinButton";
import {
  browserTimeZone,
  formatSessionDay,
  formatTimeRange,
  formatWorkshopPrice,
  inputClass,
  surfaceClass,
  workshopStatusClass,
  workshopStatusLabel,
  type WorkshopDisplayStatus,
} from "./workshopHelpers";
import { JOIN_OPENS_MS, useNow } from "./useNow";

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

function statusOf(item: WorkshopPublicListItem): WorkshopDisplayStatus {
  if (item.state === "live") return "live";
  if (item.state === "ended") return "past";
  return "upcoming";
}

/** Where the person stands with it, for the row's second line. */
function standingText(
  item: WorkshopPublicListItem,
  standing: Standing,
  userId: string | undefined,
): string {
  if (item.kind === "meeting") {
    return item.host.userId === userId ? "You host" : "You're invited";
  }
  if (standing?.attending) return "You're in";
  if (standing?.declined) return "Not going";
  if (item.courseId) {
    return item.courseTitle ? `For ${item.courseTitle}` : "Course only";
  }
  if (item.priceMinor) {
    return formatWorkshopPrice(item.priceMinor, item.currency);
  }
  return "Open to everyone";
}

/**
 * The Live page for team members and learners, laid out like the staff
 * list: the bar on top for what is on now, then their meetings (hosted or
 * invited to) and the academy's workshops, upcoming or past.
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
  const [search, setSearch] = useState("");
  const now = useNow();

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
  const query = search.trim().toLowerCase();
  const items = (when === "upcoming" ? upcoming : past).filter(
    (item) =>
      !query ||
      item.title.toLowerCase().includes(query) ||
      item.host.name.toLowerCase().includes(query),
  );
  const isIn = (item: WorkshopPublicListItem) =>
    item.kind === "meeting" || Boolean(standingOf(item.id)?.attending);

  const open = (item: WorkshopPublicListItem) =>
    onNavigatePage?.(`${WORKSHOPS_PATH}/${item.slug}`);

  const loading = workshops.isLoading || (signedIn && meetings.isLoading);
  const noun = kind === "meetings" ? "meeting" : "workshop";

  return (
    <main className={LIVE_PAGE_CLASS} aria-labelledby="live-page-title">
      {onNavigatePage && signedIn ? (
        <PageTopWorkshopStrip onNavigatePage={onNavigatePage} />
      ) : null}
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

        <div className="mt-4 flex flex-col gap-3 px-3 pb-3 sm:flex-row sm:items-center sm:justify-between sm:px-7 sm:pb-5">
          <SegmentTabs
            label={`Upcoming or past ${noun}s`}
            value={when}
            onChange={setWhen}
            tabs={[
              {
                id: "upcoming",
                label: "Upcoming",
                count: source.data ? upcoming.length : undefined,
              },
              {
                id: "past",
                label: "Past",
                count: source.data ? past.length : undefined,
              },
            ]}
          />
          <label className="relative flex min-w-0 items-center sm:w-72">
            <MagnifyingGlass
              size={16}
              className="pointer-events-none absolute left-3 text-(--muted)"
            />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search"
              aria-label={`Search ${noun}s`}
              className={`${inputClass} w-full pl-9! pr-9!`}
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-2.5 flex size-6 cursor-pointer items-center justify-center rounded-md text-(--muted) hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] hover:text-(--text)"
              >
                <X size={14} weight="bold" />
              </button>
            ) : null}
          </label>
        </div>

        {loading ? (
          <WorkshopsListLoadingRows />
        ) : items.length === 0 ? (
          <EmptyState
            title={
              query
                ? "Nothing matches"
                : when === "past"
                  ? `No past ${noun}s`
                  : kind === "meetings"
                    ? "No meetings coming up"
                    : "No workshops scheduled"
            }
            text={
              query
                ? "Try another name."
                : kind === "meetings"
                  ? when === "past"
                    ? "Meetings you were in show here once they end."
                    : "When someone invites you to a meeting, it shows here and in your calendar."
                  : when === "past"
                    ? "Past workshops and their recordings show here."
                    : "New workshops show here and in your calendar."
            }
          />
        ) : (
          <ul className="m-0 list-none divide-y divide-[color-mix(in_srgb,var(--text)_8%,transparent)] p-0">
            {items.map((item) => (
              <LiveRow
                key={item.id}
                item={item}
                standing={standingOf(item.id)}
                userId={user?.id}
                now={now}
                canJoin={
                  when === "upcoming" && isIn(item) && joinOpen(item, now)
                }
                onOpen={() => open(item)}
              />
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="grid place-items-center p-6 text-center sm:p-12">
      <span className="flex size-10 items-center justify-center rounded-xl bg-(--accent)/10 text-(--accent) sm:size-11">
        <VideoConference size={22} weight="bold" />
      </span>
      <h3 className="mt-3 text-sm font-semibold">{title}</h3>
      <p className="mt-1 max-w-sm text-xs leading-5 text-(--muted)">{text}</p>
    </div>
  );
}

/** One meeting or workshop, in the staff list's row layout. */
function LiveRow({
  item,
  standing,
  userId,
  now,
  canJoin,
  onOpen,
}: {
  item: WorkshopPublicListItem;
  standing: Standing;
  userId: string | undefined;
  now: number;
  canJoin: boolean;
  onOpen: () => void;
}) {
  const zone = browserTimeZone();
  const status = statusOf(item);
  const ended = item.lastSessionEndsAt;
  const started =
    item.state === "live" ||
    (item.nextSessionAt !== null &&
      new Date(item.nextSessionAt).getTime() <= now);
  return (
    <li className="grid gap-3 px-3 py-3 transition-colors hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] sm:grid-cols-[7rem_minmax(0,1fr)_auto] sm:items-center sm:gap-5 sm:px-7 sm:py-4">
      <button
        type="button"
        onClick={onOpen}
        className="hidden cursor-pointer sm:block"
        tabIndex={-1}
        aria-hidden="true"
      >
        <CoverThumb coverUrl={item.coverUrl} title={item.title} />
      </button>

      <button
        type="button"
        onClick={onOpen}
        className="min-w-0 cursor-pointer text-left"
        aria-label={`Open ${item.title}`}
      >
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold text-(--text) sm:text-[15px]">
            {item.title}
          </span>
          <span
            className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${workshopStatusClass(status)}`}
          >
            {workshopStatusLabel(status)}
          </span>
        </span>
        <span className="mt-0.5 block truncate text-xs text-(--muted)">
          {item.host.name} · {standingText(item, standing, userId)}
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-(--text-secondary,var(--muted))">
          <span className="inline-flex items-center gap-1.5">
            <CalendarBlank size={14} />
            {item.nextSessionAt && item.nextSessionEndsAt
              ? `${formatSessionDay(item.nextSessionAt, zone)}, ${formatTimeRange(
                  item.nextSessionAt,
                  item.nextSessionEndsAt,
                  zone,
                )}`
              : ended
                ? `Ended ${formatSessionDay(ended, zone)}`
                : "No sessions yet"}
            {item.sessionCount > 1 ? ` · ${item.sessionCount} sessions` : null}
          </span>
        </span>
      </button>

      <div className="flex items-center justify-end gap-3">
        {canJoin ? (
          <WorkshopJoinButton
            workshopId={item.id}
            joinable={{ sessionId: item.nextSessionId!, passcode: null }}
            size="sm"
            label={started ? "Join now" : "Join"}
            {...(item.kind === "meeting"
              ? { liveHref: liveClassPath(item.slug, item.nextSessionId!) }
              : {})}
          />
        ) : (
          <button
            type="button"
            onClick={onOpen}
            className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-(--accent)"
          >
            Open
            <ArrowRight size={14} weight="bold" />
          </button>
        )}
      </div>
    </li>
  );
}
