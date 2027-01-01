import { ArticleIcon as Article } from "@phosphor-icons/react/Article";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { CalendarXIcon as CalendarX } from "@phosphor-icons/react/CalendarX";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { CreditCardIcon as CreditCard } from "@phosphor-icons/react/CreditCard";
import { DotsThreeIcon as DotsThree } from "@phosphor-icons/react/DotsThree";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { EyeSlashIcon as EyeSlash } from "@phosphor-icons/react/EyeSlash";
import { FilmStripIcon as FilmStrip } from "@phosphor-icons/react/FilmStrip";
import { GlobeIcon as Globe } from "@phosphor-icons/react/Globe";
import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import type { Icon } from "@phosphor-icons/react";
import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from "@tanstack/react-query";
import type {
  EmailWorkshopLearnersRequest,
  EmailWorkshopLearnersResponse,
  WorkshopAdmin,
} from "@veolms/contracts";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router";

import { Button } from "../components/Button";
import { LoadError } from "../components/LoadError";
import { SidePanelHeader, UnsavedPanelGuard } from "../components/SidePanel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { DiscussionMarkdown } from "../learning/discussion-editor/DiscussionMarkdown";
import { getApiError, type ApiError } from "../lib/api-error";
import { nowOrNever } from "../lib/nowOrNever";
import { copyTextToClipboard } from "../lib/clipboard";
import { liveClassPath, openLiveClass } from "../live/liveClassLink";
import { backToCall, useOnCall } from "../live/onCallSignal";
import { askFirst } from "../shell/askFirst";
import {
  useCancelWorkshop,
  useDeleteWorkshop,
  usePublishWorkshop,
  useUnpublishWorkshop,
  useUpdateWorkshop,
  useWorkshopAdmin,
  useWorkshopPublishCheck,
  workshopKeys,
  workshopsService,
} from "../services/workshops";
import { useAuthStore } from "../store/auth.store";
import { StudentAvatar } from "../students/StudentAvatar";
import { SmallWindow } from "../tasks/SmallWindow";
import { taskFieldClasses } from "../tasks/taskPageStyles";
import { absoluteClassUrl } from "./calendarLinks";
import { useKeptForm } from "./keptForm";
import {
  Fact,
  fieldLabelClasses,
  MenuAction,
  noButton,
  panelButtonClasses,
  panelCardClasses,
  PanelLead,
  panelLineClasses,
  PanelPlace,
  PanelTabs,
  PanelWait,
  SwitchLine,
  WindowButtons,
  type SayDone,
} from "./LivePanelParts";
import { LiveStatus, liveStateWord } from "./LiveStatus";
import {
  clockSpan,
  dayName,
  liveStateOf,
  onDay,
  sessionAhead,
  type LiveState,
} from "./liveTimes";
import { useNow } from "./useNow";
import { WorkshopForm } from "./WorkshopForm";
import {
  durationMinutes,
  formatDuration,
  formatWorkshopPrice,
} from "./workshopHelpers";
import { WorkshopPeople } from "./WorkshopPeople";
import { WorkshopRecordings } from "./WorkshopRecordings";

/** What the panel shows of a workshop; "edit" is its form. */
export type WorkshopTab = "details" | "people" | "recordings" | "edit";

const peopleCount = (count: number) =>
  `${count} ${count === 1 ? "person" : "people"}`;

/** A workshop in the Live page's side panel: a new one, or an open one. */
export function WorkshopPanel({
  workshopId,
  tab,
  onTab,
  position,
  canManage,
  say,
  onCreated,
  onDeleted,
}: {
  /** The workshop to show; "create" starts one. */
  workshopId: string;
  tab: WorkshopTab;
  onTab: (tab: WorkshopTab) => void;
  /** "2 of 9" in the list; none when it is not in it. */
  position: string | null;
  canManage: boolean;
  say: SayDone;
  onCreated: (workshopId: string) => void;
  onDeleted: () => void;
}) {
  const isNew = workshopId === "create";
  const { data: workshop, ...query } = useWorkshopAdmin(
    isNew ? null : workshopId,
    { refetchOnMount: "always" },
  );
  // Deleted: once the panel is gone, its old address must not show it again.
  const queryClient = useQueryClient();
  const deletedRef = useRef(false);
  useEffect(
    () => () => {
      if (!deletedRef.current) return;
      deletedRef.current = false;
      queryClient.removeQueries({
        queryKey: workshopKeys.adminDetail(workshopId),
      });
    },
    [queryClient, workshopId],
  );
  const [uploads, setUploads] = useState<readonly string[]>([]);
  const markUploading = useCallback(
    (sessionId: string, on: boolean) =>
      setUploads((current) =>
        current.includes(sessionId) === on
          ? current
          : on
            ? [...current, sessionId]
            : current.filter((id) => id !== sessionId),
      ),
    [],
  );

  if (isNew)
    return (
      <WorkshopForm
        workshop={null}
        say={say}
        onSaved={({ id }) => onCreated(id)}
        onCancel={() => undefined}
      />
    );
  const edits = tab === "edit" && canManage && Boolean(workshop);
  return (
    <>
      {edits ? (
        <WorkshopForm
          workshop={workshop!}
          uploading={uploads.length > 0}
          say={say}
          onSaved={() => onTab("details")}
          onCancel={() => onTab("details")}
        />
      ) : (
        <>
          <SidePanelHeader
            title={<PanelPlace noun="Workshop" position={position} />}
          />
          <UnsavedPanelGuard
            unsaved={uploads.length > 0}
            // Deleted: there is nothing left to upload for.
            allows={() => deletedRef.current}
            title="Stop the upload?"
            description="The recording is still uploading. If you leave, it stops and you have to start again."
          />
        </>
      )}
      {workshop ? (
        // Stays under the form: a recording may still be uploading.
        <WorkshopView
          workshop={workshop}
          tab={tab === "edit" ? "details" : tab}
          hidden={edits}
          onTab={onTab}
          canManage={canManage}
          uploading={uploads.length > 0}
          say={say}
          onDeleted={() => {
            deletedRef.current = true;
            onDeleted();
          }}
          onUploading={markUploading}
        />
      ) : query.isError ? (
        <div className="p-5">
          <LoadError
            named
            subject="this workshop"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        </div>
      ) : (
        <PanelWait />
      )}
    </>
  );
}

/** The day that runs or comes next; when all are over, the last. */
function sessionOf(workshop: WorkshopAdmin, now: number) {
  const days = [...workshop.sessions].sort(
    (a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt),
  );
  const ahead = days.filter((session) =>
    sessionAhead({ status: workshop.status, session }, now),
  );
  return (
    ahead.find((session) => session.state === "live") ??
    ahead[0] ??
    days.at(-1) ??
    null
  );
}

type Window = "publish" | "cancel" | "delete" | "email";

function WorkshopView({
  workshop,
  tab,
  hidden,
  onTab,
  canManage,
  uploading,
  say,
  onDeleted,
  onUploading,
}: {
  workshop: WorkshopAdmin;
  tab: Exclude<WorkshopTab, "edit">;
  hidden: boolean;
  onTab: (tab: WorkshopTab) => void;
  canManage: boolean;
  uploading: boolean;
  say: SayDone;
  onDeleted: () => void;
  onUploading: (sessionId: string, uploading: boolean) => void;
}) {
  const navigate = useNavigate();
  const viewerId = useAuthStore((store) => store.user?.id);
  const now = useNow(15_000);
  const { id: workshopId, status } = workshop;
  const session = sessionOf(workshop, now);
  const state: LiveState = liveStateOf({ status, session }, now);
  const draft = status === "draft";
  const published = status === "published";
  const over = state === "ended" || state === "cancelled";
  const canJoin = state === "live" || state === "soon";
  const page = `/workshops/${workshop.slug}`;
  const call = useOnCall();
  const onCall = session !== null && session.id === call?.sessionId;
  // Our own room opens any time. A link elsewhere goes through the
  // workshop's page, which signs the person in and shows the passcode.
  const room =
    onCall && session
      ? () => backToCall(workshop.slug, session.id, (to) => void navigate(to))
      : published && !over && session
        ? session.delivery === "live"
          ? () =>
              openLiveClass(
                liveClassPath(workshop.slug, session.id),
                (to) => void navigate(to),
              )
          : canJoin
            ? () => void navigate(page)
            : null
        : null;

  const check = useWorkshopPublishCheck(workshopId, { enabled: draft });
  const issues = check.data?.issues ?? [];
  const update = useUpdateWorkshop();
  const publish = usePublishWorkshop();
  const unpublish = useUnpublishWorkshop();
  // Here and not in their windows: what follows must happen without those too.
  const cancel = useCancelWorkshop();
  const remove = useDeleteWorkshop();
  const email = useMutation<
    EmailWorkshopLearnersResponse,
    ApiError,
    EmailAudience
  >({
    ...nowOrNever((audience) =>
      workshopsService.emailLearners(workshopId, audience),
    ),
  });
  const busy =
    publish.isPending ||
    cancel.isPending ||
    remove.isPending ||
    email.isPending;
  const [open, setOpen] = useState<Window | null>(null);
  const buttonsRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  // Back from the form, the keyboard is on "Edit".
  const wasHidden = useRef(hidden);
  useEffect(() => {
    if (wasHidden.current && !hidden)
      buttonsRef.current
        ?.querySelector<HTMLElement>("[data-panel-button=Edit]")
        ?.focus({ preventScroll: true });
    wasHidden.current = hidden;
  }, [hidden]);
  const shut = () => {
    setOpen(null);
    moreRef.current?.focus();
  };
  const failed = (error: unknown) =>
    say(getApiError(error).message || "Couldn't save it.");
  const windowOf = (name: Window) => ({
    anchor: buttonsRef,
    open: open === name,
    busy,
    stays: true,
    onOpenChange: (next: boolean) => (next ? setOpen(name) : shut()),
    trigger: noButton,
  });

  // Drafts have no recordings yet.
  const shown = draft && tab === "recordings" ? "details" : tab;
  const [filmed, setFilmed] = useState(false);
  useEffect(() => {
    if (shown === "recordings") setFilmed(true);
  }, [shown]);

  const takeBack = () =>
    unpublish.mutate(workshopId, {
      onSuccess: () =>
        say("Now a draft. Learners do not see it.", () =>
          publish.mutateAsync({ workshopId, announce: false }),
        ),
      onError: failed,
    });
  const copy = async () =>
    say(
      (await copyTextToClipboard(absoluteClassUrl(page)))
        ? "Link copied."
        : "Couldn't copy it.",
    );
  const learnerView = () => globalThis.open(page, "_blank", "noopener");
  const button = (
    name: string,
    ButtonIcon: Icon,
    onClick: () => void,
    main = false,
    disabled = false,
  ) => (
    <Button
      key={name}
      data-panel-button={name}
      motion="static"
      elevation="flat"
      variant={main ? "primary" : "quiet"}
      className={panelButtonClasses}
      disabled={disabled}
      onClick={onClick}
    >
      <ButtonIcon size={18} aria-hidden="true" />
      {name}
    </Button>
  );
  const buttons = [
    draft && canManage
      ? button("Publish", Eye, () => setOpen("publish"), true, check.isPending)
      : null,
    room
      ? button(
          onCall ? "Back to call" : canJoin ? "Join now" : "Open room",
          VideoCamera,
          room,
          true,
        )
      : null,
    canManage
      ? button("Edit", PencilSimple, () => onTab("edit"), !draft && !room)
      : null,
  ].filter(Boolean);
  // A learner has no page for a draft.
  const viewsInRow = !draft && buttons.length < 2;

  return (
    <div
      className={`min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4.5 overflow-x-hidden overflow-y-auto overscroll-contain px-5 pt-4.5 pb-6 max-sm:px-4 ${hidden ? "hidden" : "grid"}`}
    >
      <PanelLead
        picture={{
          kind: "workshop",
          coverUrl: workshop.coverUrl,
          title: workshop.title,
        }}
        line={workshop.summary ?? "Workshop"}
        onFailed={say}
        onPicture={
          canManage
            ? (cover) => {
                const back = {
                  coverMediaId: workshop.coverMediaId,
                  coverUrl: workshop.coverUrl,
                };
                update.mutate(
                  { workshopId, payload: cover },
                  {
                    onSuccess: () =>
                      say("Picture changed.", () =>
                        update.mutateAsync({ workshopId, payload: back }),
                      ),
                    onError: failed,
                  },
                );
              }
            : undefined
        }
      />

      {buttons.length > 0 || viewsInRow ? (
        <div ref={buttonsRef} className="flex gap-2.5">
          {buttons}
          {viewsInRow ? button("Learner view", Eye, learnerView) : null}
          {canManage || published ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                ref={moreRef}
                aria-label="More for this workshop"
                title="More for this workshop"
                className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-xl border-0 bg-(--surface-strong) text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
              >
                <DotsThree size={20} weight="bold" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-60">
                {published ? (
                  <MenuAction
                    icon={Copy}
                    label="Copy link"
                    onPick={() => void copy()}
                  />
                ) : null}
                {!draft && !viewsInRow ? (
                  <MenuAction
                    icon={Eye}
                    label="Learner view"
                    onPick={learnerView}
                  />
                ) : null}
                {canManage && published && !over ? (
                  <MenuAction
                    icon={EnvelopeSimple}
                    label="Email learners the details"
                    onPick={() => setOpen("email")}
                  />
                ) : null}
                {canManage && published ? (
                  <>
                    <MenuAction
                      icon={EyeSlash}
                      label="Unpublish"
                      onPick={() =>
                        // A draft has no recordings: its upload would end.
                        uploading
                          ? askFirst(
                              {
                                title: "Stop the upload?",
                                description:
                                  "The recording is still uploading. If you unpublish, it stops and you have to start again.",
                                confirmLabel: "Unpublish",
                              },
                              takeBack,
                            )
                          : takeBack()
                      }
                    />
                    <MenuAction
                      icon={CalendarX}
                      label="Cancel workshop"
                      danger
                      onPick={() => setOpen("cancel")}
                    />
                  </>
                ) : null}
                {canManage && !published ? (
                  <MenuAction
                    icon={Trash}
                    label="Delete workshop"
                    danger
                    onPick={() => setOpen("delete")}
                  />
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      ) : null}
      {canManage ? (
        <>
          <SmallWindow
            {...windowOf("publish")}
            icon={issues.length ? WarningCircle : Eye}
            title={issues.length ? "Not ready yet" : "Publish this workshop?"}
            line={
              issues.map(({ message }) => message).join(" ") ||
              "Learners can see it right away."
            }
          >
            {() =>
              issues.length ? (
                <WindowButtons
                  no="Close"
                  yes="Edit workshop"
                  onNo={shut}
                  onYes={() => {
                    setOpen(null);
                    onTab("edit");
                  }}
                />
              ) : (
                <PublishWindow
                  workshop={workshop}
                  publish={publish}
                  unpublish={unpublish}
                  say={say}
                  onClose={shut}
                />
              )
            }
          </SmallWindow>
          <SmallWindow
            {...windowOf("cancel")}
            icon={CalendarX}
            danger
            title="Cancel this workshop?"
            line={`${
              over
                ? "Everybody in it is told, with your reason."
                : workshop.invitedCount > 0
                  ? `${peopleCount(workshop.invitedCount)} ${workshop.invitedCount === 1 ? "is" : "are"} told, with your reason.`
                  : "Nobody is in it yet."
            }`}
          >
            {() => (
              <CancelWindow
                workshop={workshop}
                cancel={cancel}
                say={say}
                onClose={shut}
              />
            )}
          </SmallWindow>
          <SmallWindow
            {...windowOf("delete")}
            icon={Trash}
            danger
            title="Delete this workshop?"
            line="It goes with its days and its list of people. This can't be undone."
          >
            {() => (
              <DeleteWindow
                workshopId={workshopId}
                remove={remove}
                say={say}
                onClose={shut}
                onDeleted={onDeleted}
              />
            )}
          </SmallWindow>
          <SmallWindow
            {...windowOf("email")}
            icon={EnvelopeSimple}
            title="Email the details"
            line="With the calendar invitation."
          >
            {() => (
              <EmailWindow
                workshop={workshop}
                email={email}
                say={say}
                onClose={shut}
              />
            )}
          </SmallWindow>
        </>
      ) : null}

      <PanelTabs
        value={shown}
        onChange={onTab}
        tabs={[
          { id: "details", label: "Details", icon: Info, tone: "text-sky-500" },
          {
            id: "people",
            label: "People",
            icon: Users,
            tone: "text-teal-500",
            count: workshop.registrationCount,
          },
          ...(draft
            ? []
            : [
                {
                  id: "recordings" as const,
                  label: "Recordings",
                  icon: FilmStrip,
                  tone: "text-orange-400",
                },
              ]),
        ]}
      />
      <div
        role="tabpanel"
        id="live-tab-panel"
        aria-labelledby={`live-tab-${shown}`}
        className="grid grid-cols-[minmax(0,1fr)] gap-3"
      >
        {shown === "details" ? (
          <WorkshopDetails
            workshop={workshop}
            state={state}
            own={workshop.host.userId === viewerId}
            issues={
              draft && canManage && check.data
                ? issues.map(({ message }) => message)
                : null
            }
            now={now}
          />
        ) : null}
        {shown === "people" ? (
          <WorkshopPeople
            workshop={workshop}
            state={state}
            canManage={canManage}
            now={now}
            say={say}
          />
        ) : null}
        {/* Stays while another part is open: it may still be uploading. */}
        {!draft && (filmed || shown === "recordings") ? (
          <div
            className={
              shown === "recordings"
                ? "grid grid-cols-[minmax(0,1fr)] gap-3"
                : "hidden"
            }
          >
            <WorkshopRecordings
              workshop={workshop}
              canManage={canManage}
              now={now}
              say={say}
              onUploading={onUploading}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Heading({
  icon: HeadingIcon,
  children,
}: {
  icon: Icon;
  children: ReactNode;
}) {
  return (
    <h3 className="m-0 mt-2.5 flex items-center gap-2 text-[0.9375rem] font-semibold text-(--text)">
      <HeadingIcon
        size={18}
        aria-hidden="true"
        className="shrink-0 text-(--muted)"
      />
      {children}
    </h3>
  );
}

function WorkshopDetails({
  workshop,
  state,
  own,
  issues,
  now,
}: {
  workshop: WorkshopAdmin;
  state: LiveState;
  own: boolean;
  /** What a draft still lacks; none for anything else. */
  issues: string[] | null;
  now: number;
}) {
  const { sessions, resources } = workshop;
  const paid = Boolean(workshop.priceMinor);
  const [audienceIcon, audience] = workshop.courseId
    ? [
        <BookOpen key="course" size={18} aria-hidden="true" />,
        `Learners of ${workshop.courseTitle ?? "one course"}`,
      ]
    : paid
      ? [
          <CreditCard key="paid" size={18} aria-hidden="true" />,
          "Everyone who pays",
        ]
      : [
          <Globe key="all" size={18} aria-hidden="true" />,
          "Everyone signed up",
        ];
  const box = (icon: ReactNode, ...lines: string[]) => (
    <div className={`grid gap-2.5 px-3.5 py-3 ${panelCardClasses}`}>
      {lines.map((line) => (
        <p
          key={line}
          className="m-0 flex items-start gap-3 text-sm/5 [overflow-wrap:anywhere] text-(--text)"
        >
          {icon}
          {line}
        </p>
      ))}
    </div>
  );
  // The line under the name cuts a long summary off.
  const about = [
    (workshop.summary?.length ?? 0) > 90 ? workshop.summary : null,
    workshop.description,
  ]
    .filter(Boolean)
    .join("\n\n");
  return (
    <>
      {issues
        ? issues.length
          ? box(
              <WarningCircle
                size={18}
                weight="fill"
                aria-hidden="true"
                className="mt-px shrink-0 text-[#d99a16] dark:text-[#fbbf24]"
              />,
              ...issues,
            )
          : box(
              <CheckCircle
                size={18}
                weight="fill"
                aria-hidden="true"
                className="mt-px shrink-0 text-emerald-500"
              />,
              "Everything is set. Learners see it when you publish.",
            )
        : null}
      {workshop.status === "cancelled"
        ? box(
            <LiveStatus state="cancelled" iconOnly />,
            [
              workshop.cancelledAt
                ? `Cancelled ${onDay(workshop.cancelledAt, now)}.`
                : "Cancelled.",
              workshop.cancelReason,
            ]
              .filter(Boolean)
              .join(" "),
          )
        : null}
      <div className={panelCardClasses}>
        <Fact label="Status" icon={<LiveStatus state={state} iconOnly />}>
          <LiveStatus state={state} wordOnly />
        </Fact>
        <Fact
          label="Host"
          icon={
            <StudentAvatar
              name={workshop.host.name}
              src={workshop.host.avatarUrl}
              size={24}
            />
          }
        >
          {own ? "You" : workshop.host.name}
        </Fact>
        <Fact label="For" icon={audienceIcon}>
          {audience}
        </Fact>
        <dl
          className={`m-0 grid grid-cols-2 border-0 border-t text-sm ${panelLineClasses}`}
        >
          {[
            [
              "Price",
              formatWorkshopPrice(workshop.priceMinor, workshop.currency),
            ],
            [
              "Seats",
              workshop.capacity === null
                ? "No limit"
                : String(workshop.capacity),
            ],
          ].map(([label, value], index) => (
            <div
              key={label}
              className={`flex min-h-11 min-w-0 items-center justify-between gap-2 px-3.5 ${index ? `border-0 border-l ${panelLineClasses}` : ""}`}
            >
              <dt className="text-[0.8125rem] text-(--muted)">{label}</dt>
              <dd className="m-0 truncate font-semibold text-(--text)">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <Heading icon={CalendarBlank}>
        {sessions.length > 1 ? `${sessions.length} days` : "When"}
      </Heading>
      <ul className={`m-0 list-none p-0 ${panelCardClasses}`}>
        {sessions.map((session, index) => {
          const dayState = liveStateOf({ status: "published", session }, now);
          return (
            <li
              key={session.id}
              className={`flex items-center gap-3 border-0 border-t px-3.5 py-2.5 first:border-t-0 ${panelLineClasses}`}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm/5.5 font-semibold text-(--text)">
                  {dayName(session.startsAt, now)},{" "}
                  {clockSpan(session.startsAt, session.endsAt)}
                </span>
                <span className="block text-[0.84375rem]/5 [overflow-wrap:anywhere] text-(--muted)">
                  {[
                    session.title ??
                      (sessions.length > 1 ? `Day ${index + 1}` : null),
                    formatDuration(
                      durationMinutes(session.startsAt, session.endsAt),
                    ),
                    session.delivery === "external" ? "outside link" : null,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </span>
              {workshop.status === "published" && dayState !== "upcoming" ? (
                <span
                  role="img"
                  aria-label={liveStateWord(dayState)}
                  title={liveStateWord(dayState)}
                  className="flex shrink-0"
                >
                  <LiveStatus state={dayState} size={20} iconOnly />
                </span>
              ) : null}
            </li>
          );
        })}
        {sessions.length === 0 ? (
          <li className="px-3.5 py-4 text-sm text-(--muted)">No day yet.</li>
        ) : null}
      </ul>

      {about ? (
        <>
          <Heading icon={Article}>About it</Heading>
          <DiscussionMarkdown
            label="About it"
            className="text-sm"
            content={{
              format: "markdown",
              markdown: about,
              plainText: about,
            }}
          />
        </>
      ) : null}
      {resources.length > 0 ? (
        <>
          <Heading icon={LinkSimple}>Links for learners</Heading>
          <div className={panelCardClasses}>
            {resources.map((resource, index) => (
              <a
                key={`${index}-${resource.url}`}
                href={resource.url}
                target="_blank"
                rel="noreferrer"
                className={`flex min-h-11 items-center justify-between gap-4 border-0 border-t px-3.5 text-sm font-semibold text-(--text) no-underline first:border-t-0 hover:bg-(--hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) ${panelLineClasses}`}
              >
                <span className="min-w-0 truncate">{resource.title}</span>
                <span className="max-w-[55%] shrink-0 truncate font-normal text-(--muted)">
                  {resource.url.replace(/^https?:\/\/(?:www\.)?/u, "")}
                </span>
              </a>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}

interface WindowProps {
  workshop: WorkshopAdmin;
  say: SayDone;
  onClose: () => void;
}

function PublishWindow({
  workshop,
  publish,
  unpublish,
  say,
  onClose,
}: WindowProps & {
  publish: ReturnType<typeof usePublishWorkshop>;
  unpublish: ReturnType<typeof useUnpublishWorkshop>;
}) {
  // Only a course's own learners are emailed unless it is switched off;
  // emailing everybody is always a choice. Told once, on the first time.
  const [emails, setEmails] = useState(Boolean(workshop.courseId));
  const canEmail = !workshop.publishedAt;
  return (
    <>
      {canEmail ? (
        <SwitchLine
          label={
            workshop.courseId
              ? "Email this course's learners"
              : "Email every learner"
          }
          line={
            workshop.priceMinor && !workshop.courseId
              ? "To announce the seats. An email cannot be taken back."
              : "With the details and a calendar invitation. An email cannot be taken back."
          }
          checked={emails}
          onChange={setEmails}
        />
      ) : null}
      <WindowButtons
        no="Not now"
        yes={publish.isPending ? "Publishing…" : "Publish"}
        busy={publish.isPending}
        onNo={onClose}
        onYes={() =>
          publish.mutate(
            { workshopId: workshop.id, announce: canEmail && emails },
            {
              onSuccess: () => {
                onClose();
                if (canEmail && emails)
                  say("Published. The emails are on their way");
                else
                  say("Published. Learners can see it now.", () =>
                    unpublish.mutateAsync(workshop.id),
                  );
              },
              onError: (error) => {
                onClose();
                say(getApiError(error).message || "Couldn't publish it.");
              },
            },
          )
        }
      />
    </>
  );
}

function CancelWindow({
  workshop,
  cancel,
  say,
  onClose,
}: WindowProps & { cancel: ReturnType<typeof useCancelWorkshop> }) {
  const paid = Boolean(workshop.priceMinor);
  const {
    values: { reason, refunds },
    set,
  } = useKeptForm(
    `workshop-cancel-${workshop.id}`,
    () => ({ reason: "", refunds: true }),
    { untilClosed: true },
  );
  return (
    <>
      <label className="grid gap-1.5">
        <span className={fieldLabelClasses}>Why is it cancelled?</span>
        <textarea
          value={reason}
          onChange={(event) => set({ reason: event.target.value })}
          rows={3}
          maxLength={500}
          autoFocus
          placeholder="The host is unwell. We will announce a new date."
          className={`${taskFieldClasses} h-auto resize-y py-2.5`}
        />
      </label>
      {paid ? (
        <SwitchLine
          label="Refund everybody who paid"
          checked={refunds}
          onChange={(next) => set({ refunds: next })}
        />
      ) : null}
      <WindowButtons
        no="Keep it"
        yes={cancel.isPending ? "Cancelling…" : "Cancel workshop"}
        danger
        busy={cancel.isPending}
        disabled={reason.trim().length < 3}
        onNo={onClose}
        onYes={() =>
          cancel.mutate(
            {
              workshopId: workshop.id,
              payload: { reason: reason.trim(), refundPaid: paid && refunds },
            },
            {
              onSuccess: () => {
                onClose();
                say(
                  paid && refunds && workshop.registrationCount > 0
                    ? "Workshop cancelled. Refunds are on their way"
                    : "Workshop cancelled",
                );
              },
              onError: (error) =>
                say(getApiError(error).message || "Couldn't cancel it."),
            },
          )
        }
      />
    </>
  );
}

function DeleteWindow({
  workshopId,
  remove,
  say,
  onClose,
  onDeleted,
}: Omit<WindowProps, "workshop"> & {
  workshopId: string;
  remove: ReturnType<typeof useDeleteWorkshop>;
  onDeleted: () => void;
}) {
  return (
    <WindowButtons
      no="Keep it"
      yes={remove.isPending ? "Deleting…" : "Delete workshop"}
      danger
      busy={remove.isPending}
      onNo={onClose}
      onYes={() =>
        remove.mutate(workshopId, {
          // The window goes with the panel: closing it too would step Back twice.
          onSuccess: onDeleted,
          onError: (error) => {
            onClose();
            say(getApiError(error).message || "Couldn't delete it.");
          },
        })
      }
    />
  );
}

type EmailAudience = EmailWorkshopLearnersRequest["audience"];

function EmailWindow({
  workshop,
  email,
  say,
  onClose,
}: WindowProps & {
  email: UseMutationResult<
    EmailWorkshopLearnersResponse,
    ApiError,
    EmailAudience
  >;
}) {
  const [audience, setAudience] = useState<EmailAudience>("registered");
  return (
    <>
      <fieldset className="m-0 -mx-1.5 grid border-0 p-0">
        <legend className="sr-only">Who gets it</legend>
        {(
          [
            [
              "registered",
              workshop.courseId
                ? "The course's learners"
                : `The ${peopleCount(workshop.invitedCount)} ${workshop.priceMinor ? "in it" : "it is open to"}`,
            ],
            ["all", "Every learner"],
          ] as const
        ).map(([value, label]) => (
          <label
            key={value}
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-1.5 text-sm font-semibold text-(--text) hover:bg-(--hover)"
          >
            <input
              type="radio"
              name="workshop-email-audience"
              checked={audience === value}
              onChange={() => setAudience(value)}
              className="size-4.5 shrink-0 cursor-pointer accent-(--accent)"
            />
            {label}
          </label>
        ))}
      </fieldset>
      <WindowButtons
        no="Not now"
        yes={email.isPending ? "Sending…" : "Send email"}
        busy={email.isPending}
        onNo={onClose}
        onYes={() =>
          email.mutate(audience, {
            onSuccess: ({ queued }) => {
              onClose();
              say(
                queued
                  ? "The details are being emailed."
                  : "That email went out in the last 10 minutes. Try again later.",
              );
            },
            onError: (error) => {
              onClose();
              say(getApiError(error).message || "Couldn't send it.");
            },
          })
        }
      />
    </>
  );
}
