import { useMemo, useRef, useState } from "react";
import {
  WORKSHOP_DEFAULT_CURRENCY,
  WORKSHOP_DEFAULT_TIME_ZONE,
  type CreateWorkshopRequest,
  type UpdateWorkshopRequest,
  type WorkshopAdmin,
  type WorkshopSessionInput,
} from "@veolms/contracts";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { ThemedSelect } from "../ThemedSelect";
import { QuizRichTextField } from "../quizzes/QuizRichTextField";
import { getApiError } from "../lib/api-error";
import {
  removeAutosyncDraft,
  useAutosync,
  type AutosyncKey,
} from "../lib/autosync";
import type { NavigateTo } from "../routing/navigation";
import { useCurrentUser } from "../services/auth";
import { useCapabilities } from "../services/authorization";
import { useMyCourses } from "../services/courses";
import { useTeamMembers } from "../services/team";
import {
  useCancelWorkshop,
  useCreateWorkshop,
  useDeleteWorkshop,
  usePublishWorkshop,
  workshopsService,
  useUnpublishWorkshop,
  useUpdateWorkshop,
  useWorkshopAdmin,
  useWorkshopPublishCheck,
} from "../services/workshops";
import { useAuthStore } from "../store/auth.store";
import { WorkshopCoverUpload, type CoverValue } from "./WorkshopCoverUpload";
import {
  WorkshopResourcesField,
  type ResourceDraft,
} from "./WorkshopResourcesField";
import {
  WorkshopSessionsField,
  newSessionDraft,
  sessionDraftFromAdmin,
  sessionDraftInstants,
  type SessionDraft,
} from "./WorkshopSessionsField";
import { WorkshopRecordingField } from "./WorkshopRecordingField";
import { WorkshopRegistrantsSection } from "./WorkshopRegistrantsSection";
import { WorkshopStateCard } from "./WorkshopStateCard";
import { WorkshopSaveStatus } from "./WorkshopSaveStatus";
import { WorkshopStatusPanel } from "./WorkshopStatusPanel";
import { WorkshopsAccessDenied } from "./WorkshopsAccessDenied";
import { WORKSHOPS_ADMIN_PATH, workshopEditPath } from "./WorkshopsAdminPage";
import {
  browserTimeZone,
  fieldClass,
  selectTriggerClass,
  surfaceClass,
} from "./workshopHelpers";

export interface WorkshopBuilderPageProps {
  workshopId?: string | null;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}

function RequiredMark() {
  return <span className="text-(--accent-ink,var(--accent))"> *</span>;
}

function FieldLabel({
  htmlFor,
  children,
  required,
  hint,
}: {
  htmlFor?: string;
  children: React.ReactNode;
  required?: boolean;
  hint?: string;
}) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-3">
      <label
        htmlFor={htmlFor}
        className="block text-[13px] font-medium text-(--text)"
      >
        {children}
        {required ? <RequiredMark /> : null}
      </label>
      {hint ? <span className="text-[12px] text-(--muted)">{hint}</span> : null}
    </div>
  );
}

type EditorTab = "details" | "recordings" | "attendance";

const EDITOR_TABS: readonly (readonly [EditorTab, string])[] = [
  ["details", "Setup"],
  ["recordings", "Recordings"],
  ["attendance", "People"],
];

/** Shown once saved: recordings and people need a workshop to exist. */
function EditorTabs({
  value,
  onChange,
}: {
  value: EditorTab;
  onChange: (tab: EditorTab) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Workshop editor"
      className="-mx-1 flex gap-1 overflow-x-auto border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-1 pb-3"
    >
      {EDITOR_TABS.map(([tab, label]) => (
        <button
          key={tab}
          type="button"
          role="tab"
          aria-selected={value === tab}
          onClick={() => onChange(tab)}
          className={`shrink-0 cursor-pointer rounded-lg px-3 py-1.5 text-[13px] font-semibold ${
            value === tab
              ? "bg-(--surface-strong) text-(--text)"
              : "text-(--muted) hover:text-(--text)"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function slugFromTitle(title: string): string {
  return title
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70)
    .replace(/-+$/g, "");
}

interface FormState {
  title: string;
  slug: string;
  slugTouched: boolean;
  summary: string;
  description: string;
  cover: CoverValue;
  hostUserId: string;
  access: "everyone" | "course";
  courseId: string;
  isPaid: boolean;
  priceRupees: string;
  hasCapacity: boolean;
  capacity: string;
  resources: ResourceDraft[];
  sessions: SessionDraft[];
}

function emptyForm(timeZone: string): FormState {
  return {
    title: "",
    slug: "",
    slugTouched: false,
    summary: "",
    description: "",
    cover: { coverMediaId: null, coverUrl: null },
    hostUserId: "",
    // Everyone by default, so a title and a time are enough to save.
    access: "everyone",
    courseId: "",
    isPaid: false,
    priceRupees: "",
    hasCapacity: false,
    capacity: "",
    resources: [],
    sessions: [newSessionDraft(timeZone)],
  };
}

function formFromWorkshop(workshop: WorkshopAdmin): FormState {
  return {
    title: workshop.title,
    slug: workshop.slug,
    slugTouched: true,
    summary: workshop.summary ?? "",
    description: workshop.description ?? "",
    cover: { coverMediaId: workshop.coverMediaId, coverUrl: workshop.coverUrl },
    hostUserId: workshop.host.userId,
    access: workshop.courseId ? "course" : "everyone",
    courseId: workshop.courseId ?? "",
    isPaid: workshop.priceMinor !== null && workshop.priceMinor > 0,
    priceRupees:
      workshop.priceMinor !== null && workshop.priceMinor > 0
        ? String(workshop.priceMinor / 100)
        : "",
    hasCapacity: workshop.capacity !== null,
    capacity: workshop.capacity !== null ? String(workshop.capacity) : "",
    // Keys that do not change between loads, so a refetch after an autosave
    // is not mistaken for an edit.
    resources: workshop.resources.map((resource, index) => ({
      key: `saved-${index}`,
      ...resource,
    })),
    sessions: workshop.sessions.map(sessionDraftFromAdmin),
  };
}

function sessionsPayload(
  sessions: SessionDraft[],
): WorkshopSessionInput[] | string {
  const payload: WorkshopSessionInput[] = [];
  for (const [index, session] of sessions.entries()) {
    const instants = sessionDraftInstants(session);
    if (!instants) return `Session ${index + 1} needs a start date and time.`;
    const joinUrl = session.joinUrl.trim();
    if (joinUrl && !/^https?:\/\//i.test(joinUrl)) {
      return `Session ${index + 1}: the meeting link must start with https://`;
    }
    payload.push({
      ...(session.id ? { id: session.id } : {}),
      title: session.title.trim() || null,
      startsAt: instants.startsAt.toISOString(),
      endsAt: instants.endsAt.toISOString(),
      timeZone: session.timeZone,
      joinUrl: session.delivery === "live" ? null : joinUrl || null,
      passcode:
        session.delivery === "live" ? null : session.passcode.trim() || null,
      delivery: session.delivery,
      liveSeatCap:
        session.delivery === "live" && session.liveSeatCap
          ? Number(session.liveSeatCap)
          : null,
      liveStreamMode: session.liveStreamMode,
      liveRecord: session.liveRecord === "yes",
    });
  }
  return payload;
}

/** The request for a form, or what is missing before it can be saved. */
function buildPayload(form: FormState): CreateWorkshopRequest | string {
  const title = form.title.trim();
  if (title.length < 3)
    return "Give the workshop a title of at least 3 characters.";
  const slug = form.slug.trim();
  if (slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return "The address may only use lowercase letters, numbers and hyphens.";
  }
  const sessions = sessionsPayload(form.sessions);
  if (typeof sessions === "string") return sessions;
  if (form.access === "course" && !form.courseId) {
    return "Pick the course, or choose everyone.";
  }
  let priceMinor: number | null = null;
  if (form.isPaid && form.access !== "course") {
    const rupees = Number(form.priceRupees);
    if (!Number.isFinite(rupees) || rupees <= 0) {
      return "Enter the price, or switch the workshop back to free.";
    }
    priceMinor = Math.round(rupees * 100);
  }
  let capacity: number | null = null;
  // Seats are only sold; free and course workshops are open to their audience.
  if (form.hasCapacity && form.isPaid && form.access !== "course") {
    const seats = Number(form.capacity);
    if (!Number.isInteger(seats) || seats <= 0) {
      return "Enter how many seats there are, or remove the limit.";
    }
    capacity = seats;
  }
  const resources = form.resources
    .map((resource) => ({
      title: resource.title.trim(),
      url: resource.url.trim(),
    }))
    .filter((resource) => resource.title || resource.url);
  for (const resource of resources) {
    if (!resource.title || !/^https?:\/\//i.test(resource.url)) {
      return "Every link needs a title and an address starting with https://";
    }
  }
  return {
    title,
    ...(slug ? { slug } : {}),
    summary: form.summary.trim() || null,
    description: form.description.trim() || null,
    coverMediaId: form.cover.coverMediaId,
    coverUrl: form.cover.coverUrl,
    ...(form.hostUserId ? { hostUserId: form.hostUserId } : {}),
    courseId: form.access === "course" && form.courseId ? form.courseId : null,
    priceMinor,
    currency: WORKSHOP_DEFAULT_CURRENCY,
    capacity,
    resources,
    sessions,
  };
}

/** Where an unsaved new workshop waits in this browser. */
const NEW_WORKSHOP_DRAFT: AutosyncKey = {
  entity: "workshop",
  entityId: "new",
  scope: "editor",
};

export function WorkshopBuilderPage({
  workshopId,
  onNavigatePage,
  setNotice,
}: WorkshopBuilderPageProps) {
  const isEditMode = Boolean(workshopId && workshopId !== "create");
  const { data: authUser, isFetched: authUserFetched } = useCurrentUser();
  const storeUser = useAuthStore((state) => state.user);
  const isAuthReady = Boolean(storeUser) || authUserFetched;
  const user = authUserFetched ? authUser : storeUser;
  const { can } = useCapabilities({ enabled: Boolean(user) });
  const canRead = Boolean(
    user && (can("workshop.read") || can("workshop.manage")),
  );
  const canManage = Boolean(user && can("workshop.manage"));

  const {
    data: workshop,
    isLoading: isLoadingWorkshop,
    error: loadError,
  } = useWorkshopAdmin(isEditMode ? workshopId : null);
  const publishCheck = useWorkshopPublishCheck(isEditMode ? workshopId : null, {
    enabled: isEditMode && workshop?.status === "draft",
  });
  const { data: myCourses } = useMyCourses({ enabled: canRead });
  const team = useTeamMembers("", { enabled: canRead });

  const createMutation = useCreateWorkshop();
  const updateMutation = useUpdateWorkshop();
  const publishMutation = usePublishWorkshop();
  const unpublishMutation = useUnpublishWorkshop();
  const cancelMutation = useCancelWorkshop();
  const [editorTab, setEditorTab] = useState<EditorTab>("details");
  const [recordingsOpened, setRecordingsOpened] = useState(false);
  if (editorTab === "recordings" && !recordingsOpened)
    setRecordingsOpened(true);
  const deleteMutation = useDeleteWorkshop();

  const defaultZone = useMemo(
    () =>
      browserTimeZone() === "UTC"
        ? WORKSHOP_DEFAULT_TIME_ZONE
        : browserTimeZone(),
    [],
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const initialForm = useMemo(
    () => (workshop ? formFromWorkshop(workshop) : emptyForm(defaultZone)),
    [workshop, defaultZone],
  );
  // A new workshop is created by its first save; later saves update it.
  const createdIdRef = useRef<string | null>(null);
  const slugLocked = Boolean(workshop && workshop.status !== "draft");

  // Every change is kept in this browser at once and sent to the server
  // after a short pause (at the latest within a minute of typing), like
  // the other editors. Nothing to press.
  const autosync = useAutosync<FormState, WorkshopAdmin>({
    key:
      isEditMode && workshopId
        ? { entity: "workshop", entityId: workshopId, scope: "editor" }
        : NEW_WORKSHOP_DRAFT,
    initialValue: initialForm,
    enabled: canManage && (!isEditMode || Boolean(workshop)),
    debounceMs: 1_500,
    maxWaitMs: 60_000,
    validate: (draft) => {
      const payload = buildPayload(draft);
      return typeof payload === "string"
        ? { valid: false, message: payload }
        : true;
    },
    sync: async (draft) => {
      const payload = buildPayload(draft) as CreateWorkshopRequest;
      const id = workshop?.id ?? createdIdRef.current;
      if (id) {
        const update: UpdateWorkshopRequest = {
          ...payload,
          ...(slugLocked ? { slug: undefined } : {}),
        };
        return updateMutation.mutateAsync({ workshopId: id, payload: update });
      }
      const created = await createMutation.mutateAsync(payload);
      createdIdRef.current = created.id;
      removeAutosyncDraft(NEW_WORKSHOP_DRAFT);
      onNavigatePage?.(workshopEditPath(created.id));
      return created;
    },
    onSynced: (saved) => formFromWorkshop(saved),
  });
  const form = autosync.value;

  const patch = (changes: Partial<FormState>) => {
    autosync.update((current) => ({ ...current, ...changes }));
  };

  const courses = useMemo(
    () =>
      (myCourses?.courses ?? []).map(
        (course) => [course.id, course.title] as const,
      ),
    [myCourses?.courses],
  );
  const hosts = useMemo(() => {
    const members = (team.data?.pages ?? []).flatMap((page) => page.members);
    const options = members
      .filter((member) => member.userId)
      .map(
        (member) =>
          [member.userId!, member.name ?? member.email] as readonly [
            string,
            string,
          ],
      );
    if (workshop && !options.some(([id]) => id === workshop.host.userId)) {
      options.unshift([workshop.host.userId, workshop.host.name]);
    }
    if (user && !options.some(([id]) => id === user.id)) {
      options.unshift([user.id, "You"]);
    }
    return options;
  }, [team.data?.pages, user, workshop]);

  // Autosaves are not "busy": the fields stay editable while one is sent.
  const isBusy =
    publishMutation.isPending ||
    unpublishMutation.isPending ||
    cancelMutation.isPending ||
    deleteMutation.isPending;

  const handleTitleChange = (title: string) => {
    patch({
      title,
      ...(form.slugTouched || slugLocked ? {} : { slug: slugFromTitle(title) }),
    });
  };

  const run = async (action: () => Promise<unknown>, notice: string) => {
    setErrorMessage(null);
    try {
      await action();
      setNotice?.(notice);
    } catch (caught) {
      setErrorMessage(getApiError(caught).message);
    }
  };

  if (!isAuthReady || (isEditMode && isLoadingWorkshop)) {
    return (
      <main className="mx-auto w-full max-w-[1320px]">
        <CenteredLoadingSpinner
          label="Loading workshop"
          className="min-h-52 py-24"
        />
      </main>
    );
  }
  if (!canRead || (!isEditMode && !canManage)) {
    return <WorkshopsAccessDenied onNavigatePage={onNavigatePage} />;
  }
  if (isEditMode && !workshop) {
    return (
      <main className="mx-auto grid w-full max-w-[1320px] gap-4">
        <WorkshopStateCard
          icon={<WarningCircle size={26} weight="duotone" />}
          title="Workshop not found"
          message={loadError?.message || "It may have been deleted."}
        >
          <Button onClick={() => onNavigatePage?.(WORKSHOPS_ADMIN_PATH)}>
            Back to workshops
          </Button>
        </WorkshopStateCard>
      </main>
    );
  }

  const readOnly = !canManage || isBusy;
  const firstSession = form.sessions
    .map((session) => ({ session, instants: sessionDraftInstants(session) }))
    .filter((item) => item.instants)
    .sort(
      (a, b) => a.instants!.startsAt.getTime() - b.instants!.startsAt.getTime(),
    )[0];
  const hasExtras = Boolean(
    form.summary ||
    form.description ||
    form.cover.coverUrl ||
    form.isPaid ||
    form.resources.length > 0,
  );
  const previewPriceMinor = form.isPaid
    ? Math.round((Number(form.priceRupees) || 0) * 100)
    : null;

  return (
    <main className="mx-auto grid w-full max-w-[1800px] gap-6">
      <header>
        <button
          type="button"
          onClick={() => onNavigatePage?.(WORKSHOPS_ADMIN_PATH)}
          className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-(--muted) hover:text-(--text) cursor-pointer"
        >
          <ArrowLeft size={16} weight="bold" />
          Back to workshops
        </button>
        <h1 className="m-0 text-[clamp(1.8rem,2.4vw,2.15rem)] font-bold leading-tight tracking-[-0.035em] text-(--text)">
          {isEditMode ? form.title || "Edit workshop" : "Create workshop"}
        </h1>
        <p className="mt-1.5 mb-0 text-[0.88rem] leading-6 text-(--muted)">
          Name it, pick a time, publish. It saves as you type.
        </p>
      </header>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-500"
        >
          <WarningCircle size={18} weight="bold" className="shrink-0" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      <div className="grid w-full min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(300px,0.42fr)]">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void autosync.flush().catch(() => undefined);
          }}
          className={`${surfaceClass} flex min-w-0 flex-col gap-8 p-5 sm:p-6`}
        >
          {workshop ? (
            <EditorTabs value={editorTab} onChange={setEditorTab} />
          ) : null}
          {editorTab === "details" ? (
            <div className="grid gap-6">
              <div className="min-w-0">
                <FieldLabel htmlFor="workshop-title" required>
                  Title
                </FieldLabel>
                <input
                  id="workshop-title"
                  type="text"
                  value={form.title}
                  onChange={(event) => handleTitleChange(event.target.value)}
                  placeholder="React performance day"
                  maxLength={160}
                  required
                  disabled={readOnly}
                  autoFocus={!isEditMode}
                  className={`${fieldClass} w-full`}
                />
              </div>

              <div className="min-w-0">
                <FieldLabel>When</FieldLabel>
                <WorkshopSessionsField
                  sessions={form.sessions}
                  onChange={(sessions) => patch({ sessions })}
                  disabled={readOnly}
                  defaultTimeZone={defaultZone}
                />
              </div>

              <div className="min-w-0">
                <FieldLabel htmlFor="workshop-access">
                  Who it&apos;s for
                </FieldLabel>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className={`${fieldClass} flex w-full items-center`}>
                    <ThemedSelect
                      id="workshop-access"
                      value={form.access}
                      onValueChange={(value) =>
                        patch({ access: value as FormState["access"] })
                      }
                      options={[
                        ["everyone", "Everyone signed up"],
                        ["course", "One course's learners"],
                      ]}
                      disabled={readOnly}
                      ariaLabel="Who it's for"
                      triggerClassName={selectTriggerClass}
                    />
                  </div>
                  {form.access === "course" ? (
                    <div className={`${fieldClass} flex w-full items-center`}>
                      <ThemedSelect
                        id="workshop-course"
                        value={form.courseId}
                        onValueChange={(value) => patch({ courseId: value })}
                        options={courses}
                        searchable
                        searchPlaceholder="Search courses"
                        defaultLimit={6}
                        disabled={readOnly || courses.length === 0}
                        ariaLabel="Course"
                        triggerClassName={selectTriggerClass}
                      />
                    </div>
                  ) : null}
                </div>
              </div>

              <details
                className="group/more rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                open={hasExtras || undefined}
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-(--text) [&::-webkit-details-marker]:hidden">
                  <span>More options</span>
                  <span className="flex items-center gap-1.5 text-[12px] font-normal text-(--muted)">
                    Summary, cover, host, price
                    <CaretRight
                      size={13}
                      weight="bold"
                      className="transition-transform group-open/more:rotate-90"
                    />
                  </span>
                </summary>
                <div className="grid gap-5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] p-4">
                  <div className="min-w-0">
                    <FieldLabel
                      htmlFor="workshop-summary"
                      hint={`${form.summary.length}/300`}
                    >
                      One-line summary
                    </FieldLabel>
                    <input
                      id="workshop-summary"
                      type="text"
                      value={form.summary}
                      onChange={(event) =>
                        patch({ summary: event.target.value.slice(0, 300) })
                      }
                      placeholder="What learners will get from it"
                      maxLength={300}
                      disabled={readOnly}
                      className={`${fieldClass} w-full`}
                    />
                  </div>

                  <div className="min-w-0">
                    <FieldLabel htmlFor="workshop-description">
                      Description
                    </FieldLabel>
                    <QuizRichTextField
                      label="Workshop description"
                      value={form.description}
                      onChange={(value) =>
                        patch({ description: value.slice(0, 10_000) })
                      }
                      documentId={`workshop-${workshopId ?? "new"}-description`}
                      placeholder="What you will cover and what to prepare."
                      minHeight="min-h-28"
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="min-w-0">
                      <FieldLabel>Cover image</FieldLabel>
                      <WorkshopCoverUpload
                        value={form.cover}
                        onChange={(cover) => patch({ cover })}
                        disabled={readOnly}
                      />
                    </div>
                    <div className="grid content-start gap-4">
                      <div className="min-w-0">
                        <FieldLabel htmlFor="workshop-host">Host</FieldLabel>
                        <div
                          className={`${fieldClass} flex w-full items-center`}
                        >
                          <ThemedSelect
                            id="workshop-host"
                            value={form.hostUserId || user?.id || ""}
                            onValueChange={(value) =>
                              patch({ hostUserId: value })
                            }
                            options={hosts}
                            searchable={hosts.length > 8}
                            searchPlaceholder="Search the team"
                            disabled={readOnly}
                            ariaLabel="Host"
                            triggerClassName={selectTriggerClass}
                          />
                        </div>
                      </div>
                      {form.access === "everyone" ? (
                        <div className="grid gap-2">
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-[13px] font-medium text-(--text)">
                              Paid
                            </span>
                            <ToggleSwitch
                              checked={form.isPaid}
                              onChange={(isPaid) => patch({ isPaid })}
                              label="Paid workshop"
                              disabled={readOnly}
                            />
                          </div>
                          {form.isPaid ? (
                            <div className="grid grid-cols-2 gap-2">
                              <div
                                className={`${fieldClass} flex w-full items-center gap-2`}
                              >
                                <span className="text-sm font-semibold text-(--muted)">
                                  ₹
                                </span>
                                <input
                                  type="number"
                                  min={1}
                                  step="1"
                                  value={form.priceRupees}
                                  onChange={(event) =>
                                    patch({ priceRupees: event.target.value })
                                  }
                                  placeholder="499"
                                  disabled={readOnly}
                                  aria-label="Price in rupees"
                                  className="w-full border-0 bg-transparent outline-none"
                                />
                              </div>
                              <input
                                type="number"
                                min={1}
                                step="1"
                                value={form.capacity}
                                onChange={(event) =>
                                  patch({
                                    capacity: event.target.value,
                                    hasCapacity: event.target.value !== "",
                                  })
                                }
                                placeholder="Seats: no limit"
                                disabled={readOnly}
                                aria-label="Number of seats"
                                className={`${fieldClass} w-full`}
                              />
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="min-w-0">
                    <FieldLabel>Links for learners</FieldLabel>
                    <WorkshopResourcesField
                      resources={form.resources}
                      onChange={(resources) => patch({ resources })}
                      disabled={readOnly}
                    />
                  </div>
                </div>
              </details>
            </div>
          ) : null}

          {/* Stays while the other tabs are used: a recording may still be
              uploading. */}
          {recordingsOpened && workshop ? (
            workshop.sessions.length > 0 ? (
              <div className="grid gap-3" hidden={editorTab !== "recordings"}>
                {workshop.sessions.map((session, index) => (
                  <WorkshopRecordingField
                    key={session.id}
                    workshopId={workshop.id}
                    course={
                      workshop.courseId
                        ? {
                            id: workshop.courseId,
                            title: workshop.courseTitle ?? "the course",
                          }
                        : null
                    }
                    session={session}
                    index={index}
                    disabled={!canManage}
                  />
                ))}
              </div>
            ) : (
              <p
                className="text-sm text-(--muted)"
                hidden={editorTab !== "recordings"}
              >
                No sessions yet.
              </p>
            )
          ) : null}

          {editorTab === "attendance" && workshop ? (
            <WorkshopRegistrantsSection
              workshop={workshop}
              canManage={canManage}
            />
          ) : null}

          {canManage ? (
            <div className="relative flex min-h-10 items-center border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] pt-4">
              <Button
                type="button"
                variant="quiet"
                elevation="flat"
                onClick={() => onNavigatePage?.(WORKSHOPS_ADMIN_PATH)}
              >
                Back
              </Button>
              <div className="pointer-events-none absolute inset-x-24 top-4 flex justify-center">
                <WorkshopSaveStatus
                  status={autosync.status}
                  error={autosync.error}
                />
              </div>
            </div>
          ) : null}
        </form>

        <WorkshopStatusPanel
          workshop={workshop ?? null}
          publishCheck={publishCheck.data}
          isBusy={isBusy}
          canManage={canManage}
          onPublish={(announce) =>
            void run(
              async () => {
                if (!workshop) return;
                await autosync.flush();
                await publishMutation.mutateAsync({
                  workshopId: workshop.id,
                  announce,
                });
              },
              !announce
                ? "Workshop published. Learners can see it now."
                : workshop?.courseId
                  ? "Workshop published. The course's learners are being emailed."
                  : "Workshop published. Every learner is being emailed.",
            )
          }
          onEmailLearners={(audience) =>
            void (async () => {
              if (!workshop) return;
              setErrorMessage(null);
              try {
                const { queued } = await workshopsService.emailLearners(
                  workshop.id,
                  audience,
                );
                setNotice?.(
                  queued
                    ? "The details are being emailed."
                    : "That email went out in the last 10 minutes. Try again later.",
                );
              } catch (caught) {
                setErrorMessage(getApiError(caught).message);
              }
            })()
          }
          onUnpublish={() =>
            void run(async () => {
              if (!workshop) return;
              await unpublishMutation.mutateAsync(workshop.id);
            }, "Workshop unpublished. It is a draft again.")
          }
          onCancel={(reason, refundPaid) =>
            void run(
              async () => {
                if (!workshop) return;
                await cancelMutation.mutateAsync({
                  workshopId: workshop.id,
                  payload: { reason, refundPaid },
                });
              },
              refundPaid
                ? "Workshop cancelled. Refunds are on their way."
                : "Workshop cancelled.",
            )
          }
          onDelete={() =>
            void run(async () => {
              if (!workshop) return;
              await deleteMutation.mutateAsync(workshop.id);
              onNavigatePage?.(WORKSHOPS_ADMIN_PATH);
            }, "Workshop deleted.")
          }
        />
      </div>
    </main>
  );
}
