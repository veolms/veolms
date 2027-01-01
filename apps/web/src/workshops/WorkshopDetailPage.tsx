import { useEffect, useState } from "react";
import { calendarEndsAt } from "@veolms/contracts";
import type {
  WorkshopPublic,
  WorkshopSessionPublic,
  WorkshopViewer,
} from "@veolms/contracts";
import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { CalendarCheckIcon as CalendarCheck } from "@phosphor-icons/react/CalendarCheck";
import { ChalkboardTeacherIcon as ChalkboardTeacher } from "@phosphor-icons/react/ChalkboardTeacher";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { LinkIcon as Link } from "@phosphor-icons/react/Link";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PlayCircleIcon as PlayCircle } from "@phosphor-icons/react/PlayCircle";
import { VideoConferenceIcon as VideoConference } from "@phosphor-icons/react/VideoConference";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";
import { WifiSlashIcon as WifiSlash } from "@phosphor-icons/react/WifiSlash";
import { AccentGlow } from "../components/AccentGlow";
import { Button } from "../components/Button";
import { LoadError } from "../components/LoadError";
import { PageBackButton } from "../components/PageBackButton";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { DiscussionMarkdown } from "../learning/discussion-editor/DiscussionMarkdown";
import { getApiError } from "../lib/api-error";
import { buildLoginPath } from "../routing/routeAccess";
import type { NavigateTo } from "../routing/navigation";
import { useCurrentUser } from "../services/auth";
import { useCapabilities } from "../services/authorization";
import {
  useRegisterForWorkshop,
  useUnregisterFromWorkshop,
  useWorkshopPublic,
  useWorkshopViewer,
  workshopRefetchInterval,
} from "../services/workshops";
import { useAuthStore } from "../store/auth.store";
import { WorkshopHostAvatar } from "./WorkshopHostAvatar";
import { liveClassPath } from "../live/liveClassLink";
import { WorkshopJoinButton } from "./WorkshopJoinButton";
import { WorkshopPayButton } from "./WorkshopPayButton";
import {
  loadRecordingPlayer,
  WorkshopRecordingPlayer,
} from "./WorkshopRecordingPlayer";
import { WorkshopStateCard } from "./WorkshopStateCard";
import { AddToCalendarButton } from "./AddToCalendarButton";
import { CalendarConsentPrompt } from "./CalendarConsentPrompt";
import { absoluteClassUrl } from "./calendarLinks";
import { WORKSHOPS_PATH } from "./WorkshopsPage";
import { LIVE_PAGE_CLASS, ListCardHeader } from "./LivePageParts";
import {
  browserTimeZone,
  formatSessionDay,
  formatSessionWhen,
  formatTimeRange,
  formatSessionTime,
  surfaceClass,
  timeZoneShortName,
  workshopEditPath,
} from "./workshopHelpers";
import { formatCountdown, JOIN_OPENS_MS, useNow } from "./useNow";

export interface WorkshopDetailPageProps {
  slug?: string | null;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}

function whenLabel(session: WorkshopSessionPublic, timeZone: string): string {
  return formatSessionWhen(session.startsAt, session.endsAt, timeZone);
}

/**
 * One workshop. The panel beside the title always offers the single thing
 * that makes sense now: when it starts, Join, the recording, or buying a
 * seat. Nobody registers; whoever it is for is in and has it in their
 * calendar from the invitation email.
 */
export function WorkshopDetailPage({
  slug,
  onNavigatePage,
  setNotice,
}: WorkshopDetailPageProps) {
  const { data: authUser, isFetched } = useCurrentUser();
  const storeUser = useAuthStore((state) => state.user);
  const user = isFetched ? authUser : storeUser;
  const { can } = useCapabilities({ enabled: Boolean(user) });
  const workshopQuery = useWorkshopPublic(slug);
  const viewerQuery = useWorkshopViewer(slug, {
    enabled: Boolean(user),
    refetchInterval: workshopRefetchInterval(
      workshopQuery.data?.sessions ?? [],
    ),
  });
  const now = useNow();
  const timeZone = browserTimeZone();
  const [recordingSessionId, setRecordingSessionId] = useState<string | null>(
    null,
  );
  // A release must not take the player before "Watch" is pressed.
  const playsRecordingHere =
    Boolean(viewerQuery.data?.canWatchRecordings) &&
    Boolean(
      workshopQuery.data?.sessions.some(
        (session) => session.hasRecording && !session.recordingLessonPath,
      ),
    );
  useEffect(() => {
    if (playsRecordingHere) void loadRecordingPlayer().catch(() => undefined);
  }, [playsRecordingHere]);

  const workshop = workshopQuery.data;
  if (workshopQuery.isLoading) {
    return (
      <main className={LIVE_PAGE_CLASS}>
        <CenteredLoadingSpinner label="Loading" className="min-h-52 py-24" />
      </main>
    );
  }
  if (!workshop) {
    // Only a real 404 says "not found". A dropped connection or a server
    // hiccup says so and offers to try again.
    const missing =
      !workshopQuery.isError || getApiError(workshopQuery.error).status === 404;
    return (
      <main className={LIVE_PAGE_CLASS}>
        {missing ? (
          <WorkshopStateCard
            icon={<VideoConference size={26} weight="duotone" />}
            title="Not found"
            message="This meeting or workshop may have been taken down, or the address is mistyped."
          >
            <Button onClick={() => onNavigatePage?.(WORKSHOPS_PATH)}>
              Back to Live
            </Button>
          </WorkshopStateCard>
        ) : (
          <WorkshopStateCard
            role="alert"
            icon={<WifiSlash size={26} weight="duotone" />}
            title="Couldn't load this page"
            message="Check your connection, then try again."
          >
            <Button
              disabled={workshopQuery.isFetching}
              onClick={() => void workshopQuery.refetch()}
            >
              {workshopQuery.isFetching ? "Trying…" : "Try again"}
            </Button>
            <Button
              variant="quiet"
              onClick={() => onNavigatePage?.(WORKSHOPS_PATH)}
            >
              Back to Live
            </Button>
          </WorkshopStateCard>
        )}
      </main>
    );
  }

  const viewer = viewerQuery.data;
  const isStaff = can("workshop.read") || can("workshop.manage");
  // Who may open (start) a session in our own live room without a seat.
  const canHost = can("workshop.manage") || workshop.host.userId === user?.id;
  const cancelled = workshop.status === "cancelled";
  const upcoming = cancelled
    ? undefined
    : workshop.sessions.find(
        (session) => new Date(session.endsAt).getTime() > now,
      );
  const recordingSession = recordingSessionId
    ? workshop.sessions.find((session) => session.id === recordingSessionId)
    : undefined;
  const canWatch = Boolean(viewer?.canWatchRecordings);

  const openRecording = (session: WorkshopSessionPublic) => {
    if (session.recordingLessonPath) {
      onNavigatePage?.(session.recordingLessonPath);
      return;
    }
    setRecordingSessionId(session.id);
  };

  const isMeeting = workshop.kind === "meeting";
  const noun = isMeeting ? "meeting" : "workshop";
  const sectionRow =
    "border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]";

  return (
    <main className={LIVE_PAGE_CLASS} aria-labelledby="workshop-title">
      <header className="flex flex-col gap-3.5 border-b border-(--border) pt-2 pb-4.5 sm:gap-5 sm:pt-0 sm:pb-7 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="flex min-h-9 min-w-0 items-center gap-2.5">
            <PageBackButton
              onClick={() => onNavigatePage?.(WORKSHOPS_PATH)}
              label="Back to Live"
              title="Back to Live"
            />
            <h1
              id="workshop-title"
              className="min-w-0 text-[clamp(1.6rem,2.4vw,2.15rem)] font-bold leading-tight tracking-[-0.035em] break-words text-(--text)"
            >
              {workshop.title}
            </h1>
          </div>
          <p className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[0.88rem] text-(--muted)">
            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-(--accent)/12 px-2.5 text-[11px] font-semibold text-(--accent-ink,var(--accent))">
              {isMeeting ? (
                <UsersThree size={13} weight="bold" />
              ) : (
                <ChalkboardTeacher size={13} weight="bold" />
              )}
              {isMeeting ? "Meeting" : "Workshop"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <WorkshopHostAvatar
                name={workshop.host.name}
                avatarUrl={workshop.host.avatarUrl}
                size={20}
              />
              Hosted by {workshop.host.name}
            </span>
            {workshop.courseTitle ? (
              <span>· For {workshop.courseTitle}</span>
            ) : null}
            {viewer?.registered && !cancelled ? (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                <CalendarCheck size={15} weight="bold" />
                You&apos;re in
              </span>
            ) : null}
          </p>
          {workshop.summary ? (
            <p className="mt-1.5 max-w-3xl text-[0.88rem] leading-6 text-(--muted)">
              {workshop.summary}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2 pt-1 sm:py-0">
          {upcoming ? (
            <AddToCalendarButton
              uid={`${upcoming.id}@veolms`}
              event={{
                title: workshop.title,
                startsAt: upcoming.startsAt,
                endsAt: calendarEndsAt(upcoming.startsAt, upcoming.endsAt),
                url: absoluteClassUrl(`/workshops/${workshop.slug}`),
                ...(workshop.summary ? { details: workshop.summary } : {}),
              }}
            />
          ) : null}
          {can("workshop.manage") && !isMeeting ? (
            <Button
              variant="quiet"
              onClick={() => onNavigatePage?.(workshopEditPath(workshop.id))}
            >
              <PencilSimple size={15} />
              Edit workshop
            </Button>
          ) : null}
        </div>
      </header>

      <CalendarConsentPrompt
        enabled={Boolean(user && viewer?.registered && !cancelled)}
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        <aside className="grid gap-4 xl:sticky xl:top-4 xl:order-2">
          <section
            aria-label={cancelled ? `This ${noun}` : `Join this ${noun}`}
            className={`${surfaceClass} relative isolate grid gap-4 p-5 sm:p-6`}
          >
            <AccentGlow className="opacity-80" />
            {workshop.coverUrl ? (
              <img
                src={workshop.coverUrl}
                alt=""
                className="aspect-video w-full rounded-xl object-cover"
              />
            ) : null}
            <ActionPanel
              workshop={workshop}
              viewer={viewer}
              viewerError={viewerQuery.error}
              onRetryViewer={() => void viewerQuery.refetch()}
              signedIn={Boolean(user)}
              upcoming={upcoming}
              now={now}
              onNavigatePage={onNavigatePage}
              setNotice={setNotice}
              onWatch={() => {
                const first = workshop.sessions.find(
                  (session) => session.hasRecording,
                );
                if (first) openRecording(first);
              }}
            />
            {upcoming ? (
              <dl className="m-0 grid gap-2.5 rounded-xl border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_70%,transparent)] p-3.5 text-[13px]">
                <div className="flex items-center gap-2.5">
                  <dt className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-(--accent)/12 text-(--accent-ink,var(--accent))">
                    <CalendarBlank size={15} weight="bold" />
                    <span className="sr-only">Date</span>
                  </dt>
                  <dd className="m-0 font-medium text-(--text)">
                    {formatSessionDay(upcoming.startsAt, timeZone)}
                  </dd>
                </div>
                <div className="flex items-center gap-2.5">
                  <dt className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-(--accent)/12 text-(--accent-ink,var(--accent))">
                    <Clock size={15} weight="bold" />
                    <span className="sr-only">Time</span>
                  </dt>
                  <dd className="m-0 font-medium text-(--text)">
                    {formatTimeRange(
                      upcoming.startsAt,
                      upcoming.endsAt,
                      timeZone,
                    )}
                  </dd>
                </div>
              </dl>
            ) : null}
          </section>
        </aside>

        <div className="grid min-w-0 gap-6 xl:order-1">
          {recordingSession ? (
            <section className={`${surfaceClass} p-4 sm:p-6`}>
              <WorkshopRecordingPlayer
                workshopId={workshop.id}
                sessionId={recordingSession.id}
                title={
                  recordingSession.title ??
                  formatSessionDay(recordingSession.startsAt, timeZone)
                }
                onClose={() => setRecordingSessionId(null)}
              />
            </section>
          ) : null}

          <section className={surfaceClass} aria-labelledby="workshop-sessions">
            <ListCardHeader
              id="workshop-sessions"
              title={
                workshop.sessions.length === 1
                  ? "Session"
                  : `${workshop.sessions.length} sessions`
              }
              description={
                cancelled
                  ? undefined
                  : isMeeting
                    ? "Join from here when it's time. Everyone invited can come in."
                    : "Each session, and its recording once it's over."
              }
            />
            <ol className="m-0 grid list-none p-0">
              {workshop.sessions.map((session, index) => (
                <SessionRow
                  key={session.id}
                  workshopId={workshop.id}
                  workshopSlug={workshop.slug}
                  cancelled={cancelled}
                  canHost={canHost}
                  session={session}
                  index={index}
                  viewer={viewer}
                  canWatch={canWatch}
                  now={now}
                  timeZone={timeZone}
                  onWatch={() => openRecording(session)}
                />
              ))}
            </ol>
          </section>

          {workshop.resources.length > 0 ? (
            <section
              className={surfaceClass}
              aria-labelledby="workshop-resources"
            >
              <ListCardHeader id="workshop-resources" title="Resources" />
              <ul className="m-0 grid list-none p-0">
                {workshop.resources.map((resource, index) => (
                  <li key={resource.url} className={index ? sectionRow : ""}>
                    <a
                      href={resource.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between gap-3 px-3 py-3 text-sm font-medium text-(--text) transition-colors hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] sm:px-7"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--accent)/10 text-(--accent-ink,var(--accent))">
                          <Link size={15} weight="bold" />
                        </span>
                        <span className="truncate">{resource.title}</span>
                      </span>
                      <ArrowSquareOut
                        size={15}
                        className="shrink-0 text-(--muted)"
                      />
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {workshop.description ? (
            <section className={surfaceClass} aria-labelledby="workshop-about">
              <ListCardHeader
                id="workshop-about"
                title={`About this ${noun}`}
              />
              <div className="px-3 py-4 sm:px-7 sm:py-5">
                <DiscussionMarkdown
                  label={`About this ${noun}`}
                  content={{
                    format: "markdown",
                    markdown: workshop.description,
                    plainText: workshop.description,
                  }}
                />
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </main>
  );
}

function SessionRow({
  workshopId,
  workshopSlug,
  cancelled,
  canHost,
  session,
  index,
  viewer,
  canWatch,
  now,
  timeZone,
  onWatch,
}: {
  workshopId: string;
  workshopSlug: string;
  cancelled: boolean;
  canHost: boolean;
  session: WorkshopSessionPublic;
  index: number;
  viewer: WorkshopViewer | undefined;
  canWatch: boolean;
  now: number;
  timeZone: string;
  onWatch: () => void;
}) {
  const starts = new Date(session.startsAt).getTime();
  const ends = new Date(session.endsAt).getTime();
  const live = session.delivery === "live";
  const liveHref = live ? liveClassPath(workshopSlug, session.id) : undefined;
  const joinable =
    viewer?.joinable.find((entry) => entry.sessionId === session.id) ??
    // The host opens the room early to start it; no registration needed.
    (live && canHost && now >= starts - 60 * 60_000
      ? { sessionId: session.id, passcode: null }
      : undefined);
  let right: React.ReactNode;
  if (now >= ends && !(live && session.liveState === "live")) {
    right =
      session.hasRecording && canWatch ? (
        <button
          type="button"
          onClick={onWatch}
          className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-semibold text-(--accent-ink,var(--accent)) hover:underline"
        >
          <PlayCircle size={16} weight="fill" />
          {session.recordingLessonPath ? "Watch in course" : "Watch recording"}
        </button>
      ) : (
        <span className="text-[12px] text-(--muted)">
          {session.hasRecording ? "Recording available" : "Ended"}
        </span>
      );
  } else if (cancelled) {
    right = <span className="text-[12px] text-(--muted)">Cancelled</span>;
  } else if (joinable) {
    right = (
      <WorkshopJoinButton
        workshopId={workshopId}
        joinable={joinable}
        size="sm"
        liveHref={liveHref}
        label={
          live && canHost && session.liveState !== "live"
            ? "Open class"
            : now >= starts || session.liveState === "live"
              ? "Join now"
              : "Join"
        }
      />
    );
  } else {
    right = (
      <span className="text-[12px] text-(--muted)">
        {now >= starts
          ? "Live now"
          : `Starts ${formatCountdown(session.startsAt, now)}`}
      </span>
    );
  }
  return (
    <li
      className={`flex flex-wrap items-center justify-between gap-3 px-3 py-3.5 sm:px-7 ${index ? "border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]" : ""}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-(--accent)/12 text-xs font-bold text-(--accent-ink,var(--accent))">
          {index + 1}
        </span>
        <div className="min-w-0">
          <p className="m-0 truncate text-sm font-semibold text-(--text)">
            {session.title ?? `Session ${index + 1}`}
          </p>
          <p className="m-0 text-[12px] text-(--muted)">
            {whenLabel(session, timeZone)}
          </p>
        </div>
      </div>
      {right}
    </li>
  );
}

/**
 * Where the session stands, at the top of the join panel: a red Live now
 * while the class runs, "waiting for the host" once it is due, else when
 * it starts in large type.
 */
function JoinStatus({
  liveNow,
  waitingForHost,
  startsIn,
}: {
  liveNow: boolean;
  waitingForHost: boolean;
  startsIn: string;
}) {
  if (liveNow) {
    return (
      <div className="flex items-center gap-2.5">
        <span className="inline-flex h-7 items-center gap-2 rounded-full bg-rose-500/12 px-3 text-[12px] font-bold tracking-wide text-rose-600 uppercase dark:text-rose-400">
          <span className="relative inline-flex size-2">
            <span className="absolute inset-0 animate-ping rounded-full bg-rose-500 opacity-60" />
            <span className="relative size-2 rounded-full bg-rose-500" />
          </span>
          Live now
        </span>
        <span className="text-[13px] text-(--muted)">It has started</span>
      </div>
    );
  }
  if (waitingForHost) {
    return (
      <div className="grid gap-0.5">
        <p className="m-0 text-lg font-bold text-(--text)">Starting soon</p>
        <p className="m-0 text-[13px] text-(--muted)">
          Waiting for the host to open the class.
        </p>
      </div>
    );
  }
  return (
    <div className="grid gap-0.5">
      <p className="m-0 text-[12px] font-semibold tracking-wide text-(--muted) uppercase">
        Starts
      </p>
      <p className="m-0 text-2xl leading-tight font-bold tracking-tight text-(--text)">
        {startsIn === "now" ? "Any moment" : startsIn}
      </p>
    </div>
  );
}

/** The one thing to do now, and the quiet "not going" switch. */
function ActionPanel({
  workshop,
  viewer,
  viewerError,
  onRetryViewer,
  signedIn,
  upcoming,
  now,
  onNavigatePage,
  setNotice,
  onWatch,
}: {
  workshop: WorkshopPublic;
  viewer: WorkshopViewer | undefined;
  /** Why the check of the seat failed, when it did. */
  viewerError: unknown;
  onRetryViewer: () => void;
  signedIn: boolean;
  upcoming: WorkshopSessionPublic | undefined;
  now: number;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
  onWatch: () => void;
}) {
  const going = useRegisterForWorkshop();
  const notGoing = useUnregisterFromWorkshop();
  const [error, setError] = useState<string | null>(null);
  const busy = going.isPending || notGoing.isPending;

  const act = (run: () => Promise<unknown>, done: string) => {
    setError(null);
    void run()
      .then(() => setNotice?.(done))
      .catch((caught: unknown) =>
        setError(
          getApiError(caught)?.message ?? "That did not work. Try again.",
        ),
      );
  };

  const frame = (children: React.ReactNode) => (
    <div className="grid gap-3">
      {children}
      {error ? (
        <p className="m-0 text-[13px] text-rose-500" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );

  if (workshop.status === "cancelled") {
    return frame(
      <>
        <p className="m-0 text-sm font-semibold text-rose-500">
          This {workshop.kind === "meeting" ? "meeting" : "workshop"} was
          cancelled
        </p>
        {workshop.cancelReason ? (
          <p className="m-0 text-[13px] text-(--muted)">
            {workshop.cancelReason}
          </p>
        ) : null}
      </>,
    );
  }

  // A meeting: no registration and no waiting for the host. The room says
  // so itself when someone was not invited.
  if (workshop.kind === "meeting" && upcoming && signedIn) {
    // Past its start it is on, whether or not anyone is in the room yet.
    const liveNow =
      upcoming.liveState === "live" ||
      now >= new Date(upcoming.startsAt).getTime();
    return frame(
      <>
        <JoinStatus
          liveNow={liveNow}
          waitingForHost={false}
          startsIn={formatCountdown(upcoming.startsAt, now)}
        />
        <WorkshopJoinButton
          workshopId={workshop.id}
          joinable={{ sessionId: upcoming.id, passcode: null }}
          size="lg"
          liveHref={liveClassPath(workshop.slug, upcoming.id)}
          label="Join now"
        />
      </>,
    );
  }

  if (!upcoming) {
    const hasRecording = workshop.sessions.some(
      (session) => session.hasRecording,
    );
    return frame(
      hasRecording && viewer?.canWatchRecordings ? (
        <Button onClick={onWatch} className="w-full">
          <PlayCircle size={17} weight="fill" />
          Watch the recording
        </Button>
      ) : (
        <>
          <p className="m-0 text-sm font-semibold text-(--text)">
            This {workshop.kind === "meeting" ? "meeting" : "workshop"} has
            ended
          </p>
          <p className="m-0 text-[13px] text-(--muted)">
            {hasRecording
              ? "The recording is for its attendees."
              : "The recording appears here once the host adds it."}
          </p>
        </>
      ),
    );
  }

  if (!signedIn) {
    // Signing in happens in the pop-up over this page, and a new visitor's
    // account is made there too, so "Join for free" is the whole step for
    // a free workshop open to everyone.
    // A meeting is for the people invited to it: never "Join for free".
    const openToAll = !workshop.courseId && workshop.kind !== "meeting";
    const free = !workshop.priceMinor;
    return frame(
      <>
        <Button
          className="w-full"
          onClick={() =>
            onNavigatePage?.(
              buildLoginPath(`${WORKSHOPS_PATH}/${workshop.slug}`, "workshop"),
            )
          }
        >
          {openToAll && free
            ? "Join for free"
            : openToAll
              ? "Get your seat"
              : "Sign in to join"}
        </Button>
        <p className="m-0 text-[13px] text-(--muted)">
          {openToAll
            ? "Your email or phone and a code. New here? Your account is made in the same step."
            : "You'll come back here after signing in."}
        </p>
      </>,
    );
  }

  if (!viewer && viewerError) {
    return frame(
      <LoadError
        compact
        subject="your seat"
        error={viewerError}
        onRetry={onRetryViewer}
      />,
    );
  }

  if (!viewer) {
    return frame(
      <CenteredLoadingSpinner label="Checking your seat" className="py-4" />,
    );
  }

  if (viewer.reason === "full") {
    return frame(
      <p className="m-0 text-sm font-semibold text-(--text)">Sold out</p>,
    );
  }

  if (viewer.reason === "payment_required") {
    return frame(
      <WorkshopPayButton
        workshop={workshop}
        onRegistered={() =>
          setNotice?.("You're in. The invitation is on its way to your email.")
        }
      />,
    );
  }

  if (viewer.reason === "course_required") {
    return frame(
      <>
        <p className="m-0 text-sm font-semibold text-(--text)">
          For learners of {workshop.courseTitle ?? "its course"}
        </p>
        {workshop.courseSlug ? (
          <Button
            variant="quiet"
            elevation="flat"
            className="w-full"
            onClick={() => onNavigatePage?.(`/courses/${workshop.courseSlug}`)}
          >
            View the course
          </Button>
        ) : null}
      </>,
    );
  }

  if (viewer.declined) {
    return frame(
      <>
        <p className="m-0 text-sm font-semibold text-(--text)">
          You said you&apos;re not going
        </p>
        <p className="m-0 text-[13px] text-(--muted)">
          You won&apos;t get reminders. You can still join if plans change.
        </p>
        <Button
          variant="quiet"
          elevation="flat"
          className="w-full"
          disabled={busy}
          onClick={() =>
            act(
              () =>
                going.mutateAsync({
                  workshopId: workshop.id,
                  slug: workshop.slug,
                }),
              "Good to have you back. Reminders are on again.",
            )
          }
        >
          I&apos;m going after all
        </Button>
      </>,
    );
  }

  const joinable = viewer.joinable.find(
    (entry) => entry.sessionId === upcoming.id,
  );
  const startsAt = new Date(upcoming.startsAt).getTime();
  const opensIn = formatCountdown(
    new Date(startsAt - JOIN_OPENS_MS).toISOString(),
    now,
  );
  const ownRoom = upcoming.delivery === "live";
  const liveNow =
    (ownRoom && upcoming.liveState === "live") || (!ownRoom && now >= startsAt);
  return frame(
    <>
      <JoinStatus
        liveNow={liveNow}
        waitingForHost={ownRoom && now >= startsAt && !liveNow}
        startsIn={formatCountdown(upcoming.startsAt, now)}
      />
      {joinable ? (
        <>
          <WorkshopJoinButton
            workshopId={workshop.id}
            joinable={joinable}
            size="lg"
            liveHref={
              ownRoom ? liveClassPath(workshop.slug, upcoming.id) : undefined
            }
            label={liveNow || now >= startsAt ? "Join now" : "Join"}
          />
          {ownRoom ? (
            <p className="m-0 text-[12.5px] leading-5 text-(--muted)">
              Opens in a new tab. Your camera and mic stay off until you turn
              them on.
            </p>
          ) : null}
        </>
      ) : (
        <p className="m-0 text-[13px] text-(--muted)">
          Join opens here {opensIn === "now" ? "any moment" : opensIn}, 15
          minutes before the start.
        </p>
      )}
      <button
        type="button"
        className="cursor-pointer justify-self-start text-[13px] font-medium text-(--muted) hover:text-(--text) disabled:opacity-50"
        disabled={busy}
        onClick={() =>
          act(
            () =>
              notGoing.mutateAsync({
                workshopId: workshop.id,
                slug: workshop.slug,
              }),
            "Noted. No more reminders for this workshop.",
          )
        }
      >
        Can&apos;t make it? I&apos;m not going
      </button>
    </>,
  );
}
