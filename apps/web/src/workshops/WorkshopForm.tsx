import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  WORKSHOP_DEFAULT_CURRENCY,
  WORKSHOP_DEFAULT_TIME_ZONE,
  type CreateWorkshopRequest,
  type UpdateWorkshopRequest,
  type WorkshopAdmin,
  type WorkshopSessionInput,
} from "@veolms/contracts";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { Button } from "../components/Button";
import { SidePanelHeader, UnsavedPanelGuard } from "../components/SidePanel";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { ThemedSelect } from "../ThemedSelect";
import { QuizRichTextField } from "../quizzes/QuizRichTextField";
import { getApiError, type ApiError } from "../lib/api-error";
import { holdPageReload } from "../lib/chunk-reload";
import {
  autosyncManager,
  readAutosyncDraftSync,
  removeAutosyncDraft,
  saveAutosyncDraft,
  useAutosync,
  type AutosyncKey,
} from "../lib/autosync";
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
import type { CoverValue } from "./coverUpload";
import { WorkshopCoverUpload } from "./WorkshopCoverUpload";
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
import { WorkshopSaveStatus } from "./WorkshopSaveStatus";
import { WorkshopWaitingFoot } from "./WorkshopWaitingFoot";
import {
  describeWaitingChange,
  learnersStillSee,
  rebaseSessions,
  sameSessions,
  type WaitingParts,
} from "./workshopWaitingChange";
import {
  WorkshopManageActions,
  WorkshopPublish,
  WorkshopStatusLine,
} from "./WorkshopStatusPanel";
import {
  browserTimeZone,
  fieldClass,
  selectTriggerClass,
} from "./workshopHelpers";

export interface WorkshopFormProps {
  /** The workshop to edit; "create" for a new one. */
  workshopId: string;
  /** Kept by the page, in the address. */
  editorTab: EditorTab;
  onEditorTabChange: (tab: EditorTab) => void;
  /** The first save of a new workshop made it. The form stays as it is. */
  onCreated: (workshopId: string) => void;
  /** Deleted, or not found: the panel closes. */
  onDone: () => void;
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

export type EditorTab = "details" | "recordings" | "attendance";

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
      className="flex shrink-0 gap-1 overflow-x-auto border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 py-2"
    >
      {EDITOR_TABS.map(([tab, label]) => (
        <button
          key={tab}
          type="button"
          role="tab"
          aria-selected={value === tab}
          onClick={() => onChange(tab)}
          className={`shrink-0 cursor-pointer rounded-lg px-3 py-1.5 text-[13px] font-semibold pointer-coarse:min-h-11 ${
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

interface FormState extends WaitingParts {
  title: string;
  slug: string;
  slugTouched: boolean;
  summary: string;
  description: string;
  cover: CoverValue;
  hostUserId: string;
  access: "everyone" | "course";
  courseId: string;
  resources: ResourceDraft[];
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

/**
 * Whether two forms hold the same saved workshop. A session passing from
 * upcoming to over is not a change someone made.
 */
function sameWorkshop(left: FormState, right: FormState): boolean {
  const text = (form: FormState) =>
    JSON.stringify({
      ...form,
      sessions: form.sessions.map(({ state: _state, ...session }) => session),
    });
  return text(left) === text(right);
}

function samePrice(left: FormState, right: FormState): boolean {
  return left.isPaid === right.isPaid && left.priceRupees === right.priceRupees;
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
    // One made from the title is not sent: the server finds a free one.
    ...(slug && form.slugTouched ? { slug } : {}),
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

/** Something under More options keeps the workshop from being saved. */
function moreOptionsProblem(form: FormState): boolean {
  return (
    typeof buildPayload(form) === "string" &&
    typeof buildPayload({ ...form, isPaid: false, resources: [] }) !== "string"
  );
}

/**
 * A workshop, new or existing, in the Live page's side panel. It saves as it
 * is typed; once published, a new time, session or price waits for Save.
 * What every workshop needs is in view; the rest waits under More
 * options.
 */
export function WorkshopForm({
  workshopId,
  editorTab,
  onEditorTabChange,
  onCreated,
  onDone,
  setNotice,
}: WorkshopFormProps) {
  const isEditMode = workshopId !== "create";
  const { data: authUser, isFetched: authUserFetched } = useCurrentUser();
  const storeUser = useAuthStore((state) => state.user);
  const user = authUserFetched ? authUser : storeUser;
  const { can } = useCapabilities({ enabled: Boolean(user) });
  const canRead = Boolean(
    user && (can("workshop.read") || can("workshop.manage")),
  );
  const canManage = Boolean(user && can("workshop.manage"));

  // A change kept in this browser is only compared with a fresh read.
  const [keptCopy] = useState(() =>
    isEditMode
      ? readAutosyncDraftSync<FormState>({
          entity: "workshop",
          entityId: workshopId,
          scope: "editor",
        })
      : null,
  );
  const {
    data: workshop,
    isLoading: isLoadingWorkshop,
    isFetching: isFetchingWorkshop,
    isFetchedAfterMount,
    error: loadError,
    refetch: refetchWorkshop,
  } = useWorkshopAdmin(isEditMode ? workshopId : null, {
    refetchOnMount: "always",
  });
  const readingAgain =
    keptCopy !== null && isFetchingWorkshop && !isFetchedAfterMount;
  const publishCheck = useWorkshopPublishCheck(isEditMode ? workshopId : null, {
    enabled: isEditMode && workshop?.status === "draft",
  });
  const { data: myCourses } = useMyCourses({ enabled: canRead });
  const team = useTeamMembers("", { enabled: canRead });
  // The Host list searches what is loaded, so it needs the whole team.
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = team;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isError, isFetchingNextPage]);

  const createMutation = useCreateWorkshop();
  const updateMutation = useUpdateWorkshop();
  const publishMutation = usePublishWorkshop();
  const unpublishMutation = useUnpublishWorkshop();
  const cancelMutation = useCancelWorkshop();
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
  const createdFromRef = useRef<{
    draft: FormState;
    created: WorkshopAdmin;
  } | null>(null);
  const formRef = useRef(initialForm);
  // Nothing is left to save: the workshop was just made, or deleted.
  const finishedRef = useRef(false);
  const [uploads, setUploads] = useState<ReadonlySet<string>>(() => new Set());
  const markUploading = useCallback(
    (sessionId: string, uploading: boolean) =>
      setUploads((current) => {
        if (current.has(sessionId) === uploading) return current;
        const next = new Set(current);
        if (uploading) next.add(sessionId);
        else next.delete(sessionId);
        return next;
      }),
    [],
  );
  const [showMore, setShowMore] = useState<boolean | null>(null);
  const slugLocked = Boolean(workshop && workshop.status !== "draft");
  const isPublished = workshop?.status === "published";
  // Learners see a published workshop: its times and price wait for Save.
  const [waitingParts, setWaitingParts] = useState<Partial<WaitingParts>>({});
  const [isSavingWaiting, setSavingWaiting] = useState(false);

  // Every change is kept in this browser at once and sent to the server
  // after a short pause (at the latest within a minute of typing), like
  // the other editors. Nothing to press.
  const autosync = useAutosync<FormState, WorkshopAdmin>({
    key:
      isEditMode && workshopId
        ? { entity: "workshop", entityId: workshopId, scope: "editor" }
        : NEW_WORKSHOP_DRAFT,
    initialValue: initialForm,
    enabled: canManage && (!isEditMode || Boolean(workshop)) && !readingAgain,
    // A new workshop has nothing on the server to be written over.
    isKeptCopyStale: isEditMode
      ? (base, server) =>
          !base ||
          !sameWorkshop(base, server) ||
          // Typed as a draft, published since: autosave no longer sends these.
          (isPublished &&
            keptCopy !== null &&
            (!sameSessions(keptCopy.value.sessions, server.sessions) ||
              !samePrice(keptCopy.value, server)))
      : undefined,
    debounceMs: 1_500,
    maxWaitMs: 60_000,
    validate: (draft) => {
      const payload = buildPayload(draft);
      return typeof payload === "string"
        ? { valid: false, message: payload }
        : true;
    },
    sync: async (draft, { previousValue }) => {
      const payload = buildPayload(draft) as CreateWorkshopRequest;
      const id = workshop?.id ?? createdIdRef.current;
      if (id) {
        // Only what was changed here: a price or seat limit someone else set
        // meanwhile stays. A published one's price goes with Save, or with a
        // change of whom the workshop is for.
        const priceGoes =
          draft.access !== previousValue.access ||
          (!isPublished && !samePrice(draft, previousValue));
        const seatsGo =
          priceGoes ||
          draft.hasCapacity !== previousValue.hasCapacity ||
          draft.capacity !== previousValue.capacity;
        const update: UpdateWorkshopRequest = {
          ...payload,
          ...(slugLocked ? { slug: undefined } : {}),
          // Learners hear of moved sessions: only Save sends those.
          ...(isPublished ? { sessions: undefined } : {}),
          ...(priceGoes ? {} : { priceMinor: undefined, currency: undefined }),
          ...(seatsGo ? {} : { capacity: undefined }),
        };
        return updateMutation.mutateAsync({ workshopId: id, payload: update });
      }
      const created = await createMutation.mutateAsync(payload);
      createdIdRef.current = created.id;
      createdFromRef.current = { draft, created };
      removeAutosyncDraft(NEW_WORKSHOP_DRAFT);
      // Someone on their way out is not brought back to it.
      if (
        openRef.current &&
        !leavingRef.current &&
        !autosyncManager.isLeaving()
      ) {
        finishedRef.current = true;
        onCreated(created.id);
      }
      return created;
    },
    onSynced: (saved) => formFromWorkshop(saved),
  });
  const saved = autosync.value;
  const form: FormState = isPublished ? { ...saved, ...waitingParts } : saved;
  formRef.current = form;
  const waiting =
    isPublished && workshop
      ? describeWaitingChange({
          saved,
          now: form,
          priceApplies: form.access === "everyone",
          currency: workshop.currency,
          invited: workshop.invitedCount,
        })
      : null;
  // Changed and changed back: nothing waits, so nothing is held against a
  // newer time someone else saves.
  const holdsNothing =
    isPublished && !waiting && Object.keys(waitingParts).length > 0;
  useEffect(() => {
    if (holdsNothing) setWaitingParts({});
  }, [holdsNothing]);
  // A save can end after the panel has closed: it must not open it again.
  const openRef = useRef(true);
  /** The panel was asked to close while that save still ran. */
  const leavingRef = useRef(false);
  useEffect(() => {
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, []);
  useEffect(() => {
    finishedRef.current = false;
  }, [workshopId]);
  // A workshop just made gets its own address, and with it its own draft.
  // What was typed since its first save goes on there: put aside before
  // useAutosync, whose effects run after this one, looks for it.
  useLayoutEffect(() => {
    const made = createdFromRef.current;
    if (!made || made.created.id !== workshopId) return;
    createdFromRef.current = null;
    removeAutosyncDraft(NEW_WORKSHOP_DRAFT);
    const typed = formRef.current;
    if (typed === made.draft) return;
    const saved = formFromWorkshop(made.created);
    saveAutosyncDraft<FormState>(
      { entity: "workshop", entityId: workshopId, scope: "editor" },
      {
        ...typed,
        sessions:
          typed.sessions === made.draft.sessions
            ? saved.sessions
            : typed.sessions,
      },
      saved,
    );
  }, [workshopId]);

  // Someone else changed the sessions while some wait here: only the changes
  // made here go on waiting.
  const seenSessions = useRef(saved.sessions);
  useEffect(() => {
    const before = seenSessions.current;
    seenSessions.current = saved.sessions;
    if (sameSessions(before, saved.sessions)) return;
    setWaitingParts((current) =>
      current.sessions
        ? {
            ...current,
            sessions: rebaseSessions(before, current.sessions, saved.sessions),
          }
        : current,
    );
  }, [saved.sessions]);

  /** Its sessions and price wait for Save where learners would see them. */
  const letItWait = (sessions: SessionDraft[], priced: boolean) => {
    const { isPaid, priceRupees, hasCapacity, capacity } = saved;
    seenSessions.current = initialForm.sessions;
    setWaitingParts({
      sessions,
      ...(priced ? { isPaid, priceRupees, hasCapacity, capacity } : {}),
    });
    autosync.mergeFromServer({
      sessions: initialForm.sessions,
      isPaid: initialForm.isPaid,
      priceRupees: initialForm.priceRupees,
      ...(priced
        ? {
            hasCapacity: initialForm.hasCapacity,
            capacity: initialForm.capacity,
          }
        : {}),
    });
  };
  const saveMyCopy = () => {
    autosync.saveHeldCopy();
    if (isPublished) letItWait(saved.sessions, !samePrice(saved, initialForm));
  };
  // Published by someone else while a price or time typed here had not been
  // saved: it waits like any other from now on. Kept is what the server had
  // before it was typed, not what someone else saved after that.
  const draftRef = useRef<{ id: string; form: FormState } | null>(null);
  useEffect(() => {
    const draft = draftRef.current;
    if (workshop && !isPublished) {
      const before = draft?.id === workshop.id ? draft.form : initialForm;
      const { sessions } = sameSessions(saved.sessions, initialForm.sessions)
        ? initialForm
        : before;
      const { isPaid, priceRupees } = samePrice(saved, initialForm)
        ? initialForm
        : before;
      draftRef.current = {
        id: workshop.id,
        form: { ...initialForm, sessions, isPaid, priceRupees },
      };
      return;
    }
    draftRef.current = null;
    if (!isPublished || draft?.id !== workshop?.id || autosync.isCopyHeld)
      return;
    const before = draft!.form;
    const priceTyped =
      !samePrice(saved, before) && !samePrice(saved, initialForm);
    const sessionsTyped =
      !sameSessions(saved.sessions, before.sessions) &&
      !sameSessions(saved.sessions, initialForm.sessions);
    if (priceTyped || sessionsTyped)
      letItWait(
        sessionsTyped
          ? rebaseSessions(
              before.sessions,
              saved.sessions,
              initialForm.sessions,
            )
          : initialForm.sessions,
        priceTyped,
      );
  });

  const payload = buildPayload(form);
  /** What is missing before it can be saved. */
  const problem = typeof payload === "string" ? payload : null;
  const savedPayload = waiting ? buildPayload(saved) : payload;
  /** What the waiting change itself still lacks. */
  const waitingProblem = typeof savedPayload === "string" ? null : problem;

  // Asked as the panel is about to close or step on. What can be saved is
  // sent at once and needs no question; the rest does.
  const mayLeave = () => {
    if (finishedRef.current) return true;
    if (uploads.size > 0) return false;
    // On its way: leaving does not stop it, and its end is told either way.
    if (isSavingWaiting) return true;
    // The kept copy stays in this browser and is asked about next time.
    if (autosync.isCopyHeld) return true;
    if (waiting) {
      // The rest needs no question; what waits does.
      void autosync.flush().catch(() => undefined);
      return false;
    }
    if (problem || !navigator.onLine) return false;
    leavingRef.current = true;
    void autosync.flush().catch(() => {
      setNotice?.(
        "The last change to the workshop was not saved. Open it again to try once more.",
      );
    });
    return true;
  };

  const patch = (changes: Partial<FormState>) => {
    leavingRef.current = false;
    if (!isPublished) {
      autosync.update((current) => ({ ...current, ...changes }));
      return;
    }
    const { sessions, isPaid, priceRupees, hasCapacity, capacity, ...rest } =
      changes;
    const seats = { hasCapacity, capacity };
    // One that waits already is replaced, whatever was saved elsewhere since.
    const seatsWait =
      waitingParts.capacity !== undefined || (form.isPaid && !saved.isPaid);
    const given = <T extends object>(parts: T) =>
      Object.fromEntries(
        Object.entries(parts).filter(([, value]) => value !== undefined),
      ) as Partial<T>;
    const waits = given({
      sessions,
      isPaid,
      priceRupees,
      ...(seatsWait ? seats : {}),
    });
    const goes = given({ ...rest, ...(seatsWait ? {} : seats) });
    if (Object.keys(waits).length > 0)
      setWaitingParts((current) => ({ ...current, ...waits }));
    if (Object.keys(goes).length > 0)
      autosync.update((current) => ({ ...current, ...goes }) as FormState);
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
  // A held copy locks the form until one of the two is chosen.
  const isBusy =
    autosync.isCopyHeld ||
    isSavingWaiting ||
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
      const { message } = getApiError(caught);
      if (openRef.current) setErrorMessage(message);
      else setNotice?.(`The workshop was not changed. ${message}`);
    }
  };

  const saveWaiting = async () => {
    if (!workshop || !waiting || typeof payload === "string") return;
    if (!navigator.onLine) {
      setErrorMessage("You are offline. Save again once you are back online.");
      return;
    }
    const sessionsWait = !sameSessions(saved.sessions, form.sessions);
    const { tells, priceWaits } = waiting;
    const seatsWait =
      (priceWaits && form.isPaid !== saved.isPaid) ||
      waitingParts.hasCapacity !== undefined ||
      waitingParts.capacity !== undefined;
    setSavingWaiting(true);
    // The form can be left while this goes on: a reload would cut it off.
    const letGo = holdPageReload();
    await run(
      async () => {
        // What saves by itself first: a save on its way holds the old times.
        await autosync.flush();
        // The whole list of sessions goes out, so it must hold what someone
        // else added meanwhile.
        if (sessionsWait) {
          const { data: latest } = await refetchWorkshop({
            throwOnError: true,
          });
          if (
            latest &&
            !sameSessions(formFromWorkshop(latest).sessions, saved.sessions)
          )
            throw {
              status: 409,
              code: "WORKSHOP_SESSIONS_CHANGED",
              message:
                "Someone else changed the sessions meanwhile. Check them, then save again.",
            } satisfies ApiError;
        }
        const updated = formFromWorkshop(
          await updateMutation.mutateAsync({
            workshopId: workshop.id,
            payload: {
              ...(sessionsWait ? { sessions: payload.sessions } : {}),
              ...(priceWaits
                ? {
                    priceMinor: payload.priceMinor,
                    currency: payload.currency,
                  }
                : {}),
              ...(form.access === "everyone" && seatsWait
                ? { capacity: payload.capacity }
                : {}),
            },
          }),
        );
        autosync.mergeFromServer({
          sessions: updated.sessions,
          isPaid: updated.isPaid,
          priceRupees: updated.priceRupees,
          hasCapacity: updated.hasCapacity,
          capacity: updated.capacity,
        });
        setWaitingParts({});
      },
      tells > 0
        ? `Saved. ${tells === 1 ? "1 learner is" : `${tells} learners are`} being told.`
        : "Saved. Learners see it now.",
    );
    letGo();
    setSavingWaiting(false);
  };

  const header = (
    <SidePanelHeader
      title={
        !isEditMode ? "New workshop" : canManage ? "Edit workshop" : "Workshop"
      }
    />
  );

  if (isEditMode && (!workshop || readingAgain)) {
    return (
      <>
        {header}
        {isLoadingWorkshop || readingAgain ? (
          <CenteredLoadingSpinner label="Loading workshop" className="py-24" />
        ) : (
          <div className="p-5 text-sm">
            <p role="alert" className="m-0 mb-4 text-(--text)">
              {loadError?.message || "This workshop may have been deleted."}
            </p>
            <Button onClick={() => void refetchWorkshop()}>Try again</Button>
          </div>
        )}
      </>
    );
  }

  const readOnly = !canManage || isBusy;
  const moreOpen = showMore ?? moreOptionsProblem(form);
  const hostName = hosts.find(([id]) => id === form.hostUserId)?.[1];
  // What is set under More options shows while they are folded.
  const moreSummary =
    [
      form.summary || form.description ? "Description" : null,
      form.cover.coverUrl ? "Cover" : null,
      hostName ? `Host: ${hostName}` : null,
      form.isPaid && form.access === "everyone"
        ? `₹${form.priceRupees || 0}`
        : null,
      form.resources.length > 0
        ? `${form.resources.length} ${form.resources.length === 1 ? "link" : "links"}`
        : null,
    ]
      .filter(Boolean)
      .join(", ") || "Summary, cover, host, price";

  return (
    <>
      <UnsavedPanelGuard
        unsaved={
          (autosync.isDirty && !autosync.isCopyHeld) ||
          uploads.size > 0 ||
          waiting !== null
        }
        allows={mayLeave}
        title={
          uploads.size > 0
            ? "Stop the upload?"
            : waiting
              ? "Leave without saving?"
              : "Not saved yet"
        }
        description={
          uploads.size > 0
            ? "The recording is still uploading. If you leave, it stops and you have to start again."
            : waiting
              ? `${waiting.title}. If you leave, learners keep what they see now.`
              : `${problem ?? "This workshop can't be saved right now."} If you leave, what you typed is kept on this device only, until you open it again.`
        }
      />
      {header}
      {workshop ? (
        <EditorTabs value={editorTab} onChange={onEditorTabChange} />
      ) : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void autosync.flush().catch(() => undefined);
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="@container flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-5">
          <WorkshopStatusLine workshop={workshop ?? null} />
          {autosync.isCopyHeld ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-500/12 px-3 py-2 text-sm text-(--text)"
            >
              <span>
                This is a copy kept on this device that was never saved. The
                workshop may have changed since. Saving your copy replaces what
                is saved now, newer sessions included.
              </span>
              <div className="flex flex-wrap gap-2">
                <Button variant="quiet" onClick={saveMyCopy}>
                  Save my copy
                </Button>
                <Button variant="quiet" onClick={autosync.discard}>
                  Discard my copy
                </Button>
              </div>
            </div>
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
                  stillSeen={
                    isPublished
                      ? (session) => learnersStillSee(saved.sessions, session)
                      : undefined
                  }
                />
              </div>

              <div className="min-w-0">
                <FieldLabel htmlFor="workshop-access">
                  Who it&apos;s for
                </FieldLabel>
                <div className="grid gap-2 @md:grid-cols-2">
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

              <div className="border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] pt-4">
                <button
                  type="button"
                  aria-expanded={moreOpen}
                  onClick={() => setShowMore(!moreOpen)}
                  className="flex min-h-11 w-full cursor-pointer items-center gap-2 text-left"
                >
                  <CaretRight
                    size={14}
                    weight="bold"
                    aria-hidden="true"
                    className={`shrink-0 text-(--muted) transition-transform ${moreOpen ? "rotate-90" : ""}`}
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-(--text)">
                      More options
                    </span>
                    {moreOpen ? null : (
                      <span className="block truncate text-xs text-(--muted)">
                        {moreSummary}
                      </span>
                    )}
                  </span>
                </button>
                {/* Kept while folded: a cover may still be uploading. */}
                <div className="mt-4 grid gap-5" hidden={!moreOpen}>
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
                      disabled={readOnly}
                    />
                  </div>

                  <div className="grid gap-4 @md:grid-cols-2">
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
              </div>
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
                    onUploadingChange={markUploading}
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

          {canManage && workshop && editorTab === "details" ? (
            <WorkshopManageActions
              workshop={workshop}
              isBusy={isBusy}
              onEmailLearners={(audience) =>
                void (async () => {
                  if (!workshop) return;
                  setErrorMessage(null);
                  if (waiting) {
                    setErrorMessage(
                      `${waiting.title}, so the email would say the old one. Save it or put it back first.`,
                    );
                    return;
                  }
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
                  // A draft again: nobody sees it, so what waited is saved.
                  autosync.update((current) => ({
                    ...current,
                    ...waitingParts,
                  }));
                  setWaitingParts({});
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
                  finishedRef.current = true;
                  onDone();
                }, "Workshop deleted.")
              }
            />
          ) : null}
        </div>

        {canManage ? (
          <div
            className={`grid shrink-0 gap-3 ${
              waiting
                ? "border-0 border-t border-solid border-[color-mix(in_srgb,var(--text)_12%,transparent)] px-5 pt-3.5 pb-4"
                : "border-t border-(--border) p-4"
            }`}
          >
            {errorMessage ? (
              <p
                role="alert"
                className="m-0 flex items-center gap-2 text-sm text-rose-500"
              >
                <WarningCircle size={18} weight="bold" className="shrink-0" />
                {errorMessage}
              </p>
            ) : null}
            {waiting ? (
              <>
                <WorkshopSaveStatus
                  status={autosync.status}
                  error={autosync.error}
                />
                <WorkshopWaitingFoot
                  change={waiting}
                  problem={waitingProblem}
                  canSave={problem === null}
                  isBusy={isBusy}
                  isSaving={isSavingWaiting}
                  onSave={() => void saveWaiting()}
                  onPutBack={() => {
                    setErrorMessage(null);
                    setWaitingParts({});
                  }}
                />
              </>
            ) : (
              <WorkshopPublish
                workshop={workshop ?? null}
                publishCheck={publishCheck.data}
                isBusy={isBusy}
                saveStatus={
                  <WorkshopSaveStatus
                    status={autosync.status}
                    error={autosync.error}
                  />
                }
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
              />
            )}
          </div>
        ) : null}
      </form>
    </>
  );
}
