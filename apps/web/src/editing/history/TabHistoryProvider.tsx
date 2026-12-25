import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AssignQuizRequest, RestoreQuizRequest } from "@veolms/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router";
import { getApiError } from "../../lib/api-error";
import {
  codingKeys,
  codingPracticeService,
} from "../../services/coding-practice";
import { courseKeys, coursesService } from "../../services/courses";
import {
  lessonNotesKeys,
  lessonNotesService,
} from "../../services/lesson-notes";
import { quizKeys, quizzesService } from "../../services/quizzes";
import { EDITOR_HISTORY_SESSION_KEY_PREFIX } from "../../store/accountBrowserState";
import { useAuthStore } from "../../store/auth.store";
import { sameValue } from "../drafts";
import type { SaveOutcome } from "../save";
import {
  createPageHistoryState,
  dropOldestTyping,
  finalize as finalizeHistory,
  goneStepMessage,
  nextUndoable,
  passedMessage,
  push as pushHistory,
  readPersistedTabHistory,
  redo as redoHistory,
  RELOAD_NOTES_MESSAGE,
  removeOtherPersistedHistories,
  TEXT_BURST_MS,
  typingStepCount,
  UNSENT_DELETE_MESSAGE,
  undo as undoHistory,
  updateLatestValue,
  writePersistedTabHistory,
  type HistoryStep,
  type HistoryThing,
  type LiveStepResult,
  type PageHistoryState,
  type PushAddInput,
  type PushHistoryStepInput,
  type PushPendingDeleteInput,
  type PushSavedDeleteInput,
  type ServerActionDescriptor,
} from "./pageHistory";
import { useEditorKeys } from "./useEditorKeys";

export type ServerActionRunner = (
  action: ServerActionDescriptor,
  direction: "undo" | "redo",
  mode: "add" | "savedDelete",
) => Promise<SaveOutcome>;

export interface LiveStepHandlers {
  undo: () => LiveStepResult | Promise<LiveStepResult>;
  redo: () => LiveStepResult | Promise<LiveStepResult>;
}

export interface ValueOwner {
  route: string;
  apply: (value: unknown) => void;
}

export interface PageHistoryContextValue {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  /** Pushes a step with live handlers; answers its id. */
  push: (input: PushHistoryStepInput) => string;
  pushAdd: (input: PushAddInput) => string;
  pushSavedDelete: (input: PushSavedDeleteInput) => string;
  pushPendingDelete: (input: PushPendingDeleteInput) => string;
  /**
   * Publishing `thing` ends Undo for its own steps made before now; Undo
   * passes them with "Can't undo past publishing <label>".
   */
  finalize: (thing: HistoryThing, label?: string) => void;
  said: string | null;
}

/** What the page's one Save lends the history (see `PageSaveProvider`). */
export interface ActiveSave {
  save: () => Promise<boolean>;
  isAsking: () => boolean;
  /** Takes a waiting delete off the queue; false when it is not queued here. */
  cancelDelete: (deleteKey: string) => boolean;
  /** Save is sending this delete now: too late to cancel, too soon to undo. */
  isSendingDelete: (deleteKey: string) => boolean;
}

export interface TabHistoryInternals {
  recordValueChange: (opts: {
    path: string;
    label: string;
    part: string;
    thing?: HistoryThing;
    isTyping: boolean;
    before: unknown;
    after: unknown;
  }) => void;
  closeTypingBurst: (path?: string) => void;
  /** Every mounted editor of a path is an owner; undo applies to all. */
  registerValueOwner: (path: string, owner: ValueOwner) => () => void;
  consumePendingApply: (
    path: string,
  ) => { found: true; value: unknown } | { found: false };
  registerActiveSave: (save: ActiveSave) => () => void;
  registerServerRunner: (
    kind: string,
    runner: ServerActionRunner,
  ) => () => void;
  /** Answers the id of the step it turned into a saved delete. */
  promotePendingDelete: (
    deleteKey: string,
    input: {
      restore: () => Promise<SaveOutcome>;
      remove: () => Promise<SaveOutcome>;
      action?: ServerActionDescriptor;
      /**
       * The step's data as it is now: read again after each live undo or
       * redo, so a Redo's new delete time is what a reload uses.
       */
      actionOf?: () => ServerActionDescriptor | undefined;
    },
  ) => string | null;
  /**
   * The editor that pushed these steps is gone: its handlers go too. A
   * saved delete's handlers belong to the page's Save (`promotePendingDelete`)
   * and stay unless `includePromoted`.
   */
  dropLive: (stepIds: readonly string[], includePromoted?: boolean) => void;
  /** "Stay" on the leave question: an Undo waiting to move page is off. */
  cancelAwaitingNavigation: () => void;
  /**
   * A waiting delete was taken back outside Undo ("Bring back"): its step
   * goes as if undone (to Redo when it is the newest step, else away), so
   * Undo does not take it back a second time.
   */
  bringBackPendingDelete: (deleteKey: string) => void;
}

const NO_HISTORY: PageHistoryContextValue = {
  canUndo: false,
  canRedo: false,
  undoLabel: null,
  redoLabel: null,
  undo: () => Promise.resolve(),
  redo: () => Promise.resolve(),
  push: () => "",
  pushAdd: () => "",
  pushSavedDelete: () => "",
  pushPendingDelete: () => "",
  finalize: () => {},
  said: null,
};

const PageHistoryContext = createContext<PageHistoryContextValue | null>(null);
const TabHistoryInternalsContext = createContext<TabHistoryInternals | null>(
  null,
);

/**
 * The tab's history. Handlers this component pushes (live callbacks) are
 * dropped when it unmounts: a later Undo of those steps uses the step's
 * data (`action`), or says "Can't undo <label> here any more".
 */
export function usePageHistory(): PageHistoryContextValue {
  const context = useContext(PageHistoryContext) ?? NO_HISTORY;
  const internals = useContext(TabHistoryInternalsContext);
  const mine = useRef(new Set<string>());
  useEffect(() => {
    const ids = mine.current;
    return () => {
      internals?.dropLive([...ids]);
      ids.clear();
    };
  }, [internals]);
  const { push, pushAdd, pushSavedDelete, pushPendingDelete } = context;
  // Stable while the provider's own push functions are: a burst of steps
  // does not rebuild every callback that lists them.
  const tracked = useMemo(() => {
    const track = (id: string) => {
      if (id) mine.current.add(id);
      return id;
    };
    return {
      push: (input: PushHistoryStepInput) => track(push(input)),
      pushAdd: (input: PushAddInput) => track(pushAdd(input)),
      pushSavedDelete: (input: PushSavedDeleteInput) =>
        track(pushSavedDelete(input)),
      pushPendingDelete: (input: PushPendingDeleteInput) =>
        track(pushPendingDelete(input)),
    };
  }, [push, pushAdd, pushPendingDelete, pushSavedDelete]);
  return useMemo(() => ({ ...context, ...tracked }), [context, tracked]);
}

export function useTabHistoryInternals(): TabHistoryInternals | null {
  return useContext(TabHistoryInternalsContext);
}

/** One kept list per signed-in user, in this tab's sessionStorage. */
const HISTORY_STORAGE_PREFIX = EDITOR_HISTORY_SESSION_KEY_PREFIX;
/** Writes wait this long for more changes (typing writes once a pause). */
const PERSIST_DELAY_MS = 300;
/** How long the line after Undo/Redo stays ("Undid: …"). */
const SAID_MS = 5000;
/** A line that asks the person to do something stays long enough to read. */
const SAID_ASKS_MS = 15_000;

const HISTORY_MOVE_KEY = "__veolmsHistoryMove";
/** Location state of a move Undo/Redo makes to its step's page. */
const HISTORY_MOVE_STATE = { [HISTORY_MOVE_KEY]: true };

/** True for a move Undo/Redo made: the leave question does not ask. */
export function isHistoryMove(state: unknown): boolean {
  return (
    typeof state === "object" &&
    state !== null &&
    (state as Record<string, unknown>)[HISTORY_MOVE_KEY] === true
  );
}

function historyStorageKey(userId: string): string {
  return `${HISTORY_STORAGE_PREFIX}${userId}`;
}

function routeBase(route: string): string {
  return (route.split(/[?#]/, 1)[0] ?? "").replace(/\/+$/, "") || "/";
}

function pendingApplyKey(route: string, path: string): string {
  return `${routeBase(route)}|${path}`;
}

function nextStepId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `hist-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/** Briefly highlights `[data-edit-path="<path>"]` after off-screen undo/redo. */
function flashEditPath(path: string | undefined): void {
  if (!path || typeof document === "undefined") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const escaped =
    typeof CSS !== "undefined" && "escape" in CSS
      ? CSS.escape(path)
      : path.replace(/"/g, '\\"');
  const selector = `[data-edit-path="${escaped}"]`;

  let attempts = 0;
  const tryFlash = () => {
    const found = document.querySelector<HTMLElement>(selector);
    // A wrapper with `display: contents` has no box: its first child shows
    // the place.
    const el =
      found && getComputedStyle(found).display === "contents"
        ? ((found.firstElementChild as HTMLElement | null) ?? found)
        : found;
    if (el) {
      el.scrollIntoView?.({ block: "nearest" });
      el.animate?.(
        [
          { outline: "2px solid var(--accent)", outlineOffset: "2px" },
          { outline: "2px solid transparent", outlineOffset: "2px" },
        ],
        { duration: 1200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
      return;
    }
    attempts += 1;
    if (attempts < 40) {
      window.requestAnimationFrame(tryFlash);
    }
  };
  window.requestAnimationFrame(tryFlash);
}

/** What a live handler's answer means: did it do the step? */
function liveOutcome(result: LiveStepResult): SaveOutcome | "nothing" {
  if (result === false) return "nothing";
  if (result === undefined || result === true) return { ok: true };
  return result;
}

/** How one undo or redo of a step went. */
type StepResult =
  /** Done; `said` is the quiet line, if any. */
  | { kind: "done"; said?: string }
  /** It can never be done here: dropped, and the next step is tried. */
  | { kind: "skip"; said: string }
  /** It failed and stays where it was, to be tried again. */
  | { kind: "retry"; said: string }
  /** The page moves first; the step moves when it arrives. */
  | { kind: "awaiting" };

interface AwaitingNavigation {
  stepId: string;
  direction: "undo" | "redo";
  routeBase: string;
  applyKey: string;
  label: string;
  path?: string;
}

/**
 * How long an Undo that moved page waits there for its editor to take the
 * value. Its editor may stay closed (a question not open): then the step
 * stays where it was and the line says so, never "Undid".
 */
const ARRIVAL_WAIT_MS = 6000;

const SENDING_DELETE_MESSAGE =
  "Save is deleting it now. Undo again once it is saved.";

export interface TabHistoryProviderProps {
  children: ReactNode;
}

/**
 * Tab-wide undo/redo history (Amendment 1): mounted once in `academy-layout.tsx`
 * so edits, adds, and saved deletes remain undoable across Save, part switches,
 * navigation between Edit lesson and Edit course, and tab reloads. The list
 * is kept in sessionStorage under the signed-in user's id and forgotten when
 * that user signs out.
 */
export function TabHistoryProvider({ children }: TabHistoryProviderProps) {
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const currentRouteRef = useRef(`${location.pathname}${location.search}`);
  currentRouteRef.current = `${location.pathname}${location.search}`;

  const userId = useAuthStore((auth) => auth.user?.id) ?? null;
  const storageKeyRef = useRef<string | null>(
    userId ? historyStorageKey(userId) : null,
  );
  const [initial] = useState(() =>
    storageKeyRef.current
      ? readPersistedTabHistory(storageKeyRef.current)
      : null,
  );

  const [state, setState] = useState<PageHistoryState>(
    () => initial?.state ?? createPageHistoryState(),
  );
  const stateRef = useRef(state);
  stateRef.current = state;

  const pendingAppliesRef = useRef<Map<string, unknown>>(
    new Map(Object.entries(initial?.pendingApplies ?? {})),
  );
  /** Steps read back after a reload: their editors' handlers are gone. */
  const loadedIdsRef = useRef(
    new Set(
      [...(initial?.state.past ?? []), ...(initial?.state.future ?? [])].map(
        (step) => step.id,
      ),
    ),
  );

  const [said, setSaid] = useState<string | null>(null);
  // The line goes after a moment (or with the next edit, below).
  useEffect(() => {
    if (said === null) return undefined;
    const timer = setTimeout(
      () => setSaid(null),
      said.startsWith("Open ") ? SAID_ASKS_MS : SAID_MS,
    );
    return () => clearTimeout(timer);
  }, [said]);
  const liveCallbacksRef = useRef(new Map<string, LiveStepHandlers>());
  const valueOwnersRef = useRef(new Map<string, Set<ValueOwner>>());
  const serverRunnersRef = useRef(new Map<string, ServerActionRunner>());
  const activeSavesRef = useRef<ActiveSave[]>([]);
  const awaitingRef = useRef<AwaitingNavigation | null>(null);
  /** Arrived on the step's page; waiting for an editor to take the value. */
  const arrivedRef = useRef<AwaitingNavigation | null>(null);
  const arrivedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Saved-delete steps whose handlers the page's Save lent. */
  const promotedIdsRef = useRef(new Set<string>());
  /**
   * Value changes recorded since the person's last key or pointer press, by
   * route and path: a second editor of the same value records the same
   * change (in the same commit, or in the one its shared value causes
   * after it, however slow the device). A copy never comes with new input;
   * a real edit always does.
   */
  const recentValuesRef = useRef(
    new Map<string, { before: unknown; after: unknown }>(),
  );
  /** The step whose editor Undo last asked to open (see `applyStep`). */
  const askedToOpenRef = useRef<string | null>(null);
  /** Bumped when the signed-in user changes: a run in flight stops. */
  const generationRef = useRef(0);
  /** The browser refused sessionStorage: keep the list in memory only. */
  const storageRefusedRef = useRef(false);

  const burstRef = useRef<{
    stepId: string;
    path: string;
    route: string;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    serverRunnersRef.current.set(
      "lessonNotes.delete",
      async (action, direction) => {
        const courseId = action.ids.courseId;
        const lessonId = action.ids.lessonId;
        if (!courseId || !lessonId) {
          return { ok: false, reason: "Missing lesson reference." };
        }
        try {
          if (direction === "undo") {
            const deletedAt = (
              action.body as { deletedAt?: string | null } | undefined
            )?.deletedAt;
            if (!deletedAt) return { ok: true };
            await lessonNotesService.restoreNotes(courseId, lessonId, {
              deletedAt,
            });
            await queryClient.invalidateQueries({
              queryKey: lessonNotesKeys.draft(courseId, lessonId),
            });
            void queryClient.invalidateQueries({
              queryKey: lessonNotesKeys.allLearner(),
            });
            void queryClient.invalidateQueries({
              queryKey: courseKeys.overviews(),
            });
            return { ok: true };
          }
          const result = await lessonNotesService.deleteNotes(
            courseId,
            lessonId,
          );
          if (action.body && typeof action.body === "object") {
            (action.body as { deletedAt?: string | null }).deletedAt =
              result.deletedAt;
          }
          queryClient.setQueryData(
            lessonNotesKeys.draft(courseId, lessonId),
            null,
          );
          void queryClient.invalidateQueries({
            queryKey: lessonNotesKeys.allLearner(),
          });
          void queryClient.invalidateQueries({
            queryKey: courseKeys.overviews(),
          });
          return { ok: true };
        } catch (error) {
          return { ok: false, reason: getApiError(error).message };
        }
      },
    );

    serverRunnersRef.current.set("quiz.delete", async (action, direction) => {
      const quizId = action.ids.quizId;
      if (!quizId) return { ok: false, reason: "Missing quiz reference." };
      try {
        if (direction === "undo") {
          const assignments =
            (
              action.body as
                { assignments?: RestoreQuizRequest["assignments"] } | undefined
            )?.assignments ?? [];
          await quizzesService.restoreQuiz(quizId, { assignments });
        } else {
          await quizzesService.deleteQuiz(quizId);
        }
        await queryClient.invalidateQueries({ queryKey: quizKeys.all });
        void queryClient.invalidateQueries({
          queryKey: lessonNotesKeys.all,
        });
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: getApiError(error).message };
      }
    });

    // A new lab: Undo deletes it, Redo brings it back where it was made.
    serverRunnersRef.current.set(
      "codingExercise.add",
      async (action, direction) => {
        const exerciseId = action.ids.exerciseId;
        if (!exerciseId) return { ok: false, reason: "Missing lab reference." };
        try {
          if (direction === "undo") {
            await codingPracticeService.deleteExercise(exerciseId);
          } else {
            // The server kept the placements while the lab was deleted.
            await codingPracticeService.restoreExercise(exerciseId, {});
          }
          await queryClient.invalidateQueries({ queryKey: codingKeys.all });
          void queryClient.invalidateQueries({
            queryKey: lessonNotesKeys.all,
          });
          return { ok: true };
        } catch (error) {
          return { ok: false, reason: getApiError(error).message };
        }
      },
    );

    // A new quiz: Undo deletes it, Redo brings it back.
    serverRunnersRef.current.set("quiz.add", async (action, direction) => {
      const quizId = action.ids.quizId;
      if (!quizId) return { ok: false, reason: "Missing quiz reference." };
      try {
        if (direction === "undo") {
          await quizzesService.deleteQuiz(quizId);
          queryClient.removeQueries({ queryKey: quizKeys.detail(quizId) });
        } else {
          await quizzesService.restoreQuiz(quizId, { assignments: [] });
        }
        await queryClient.invalidateQueries({ queryKey: quizKeys.all });
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: getApiError(error).message };
      }
    });

    serverRunnersRef.current.set("quiz.detach", async (action, direction) => {
      const courseId = action.ids.courseId;
      const lessonId = action.ids.lessonId;
      if (!courseId || !lessonId) {
        return { ok: false, reason: "Missing lesson reference." };
      }
      try {
        if (direction === "undo") {
          const payload = (
            action.body as { payload?: AssignQuizRequest } | undefined
          )?.payload;
          if (!payload) return { ok: false, reason: "Missing attachment." };
          const created = await quizzesService.assign(
            courseId,
            lessonId,
            payload,
          );
          action.ids.assignmentId = created.id;
        } else {
          let assignmentId = action.ids.assignmentId;
          if (!assignmentId && action.ids.quizId) {
            const list = await quizzesService.listCourseAssignments(courseId);
            assignmentId = list.find(
              (item) =>
                item.quizId === action.ids.quizId && item.lessonId === lessonId,
            )?.id;
          }
          if (assignmentId) {
            await quizzesService.deleteAssignment(assignmentId);
          }
        }
        await queryClient.invalidateQueries({ queryKey: quizKeys.all });
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: getApiError(error).message };
      }
    });

    serverRunnersRef.current.set(
      "quizQuestion.delete",
      async (action, direction) => {
        const quizId = action.ids.quizId;
        const questionId = action.ids.questionId;
        if (!quizId || !questionId) {
          return { ok: false, reason: "Missing question reference." };
        }
        try {
          if (direction === "undo") {
            await quizzesService.restoreQuestion(quizId, questionId);
          } else {
            await quizzesService.deleteQuestion(quizId, questionId);
          }
          await queryClient.invalidateQueries({
            queryKey: quizKeys.detail(quizId),
          });
          return { ok: true };
        } catch (error) {
          return { ok: false, reason: getApiError(error).message };
        }
      },
    );

    serverRunnersRef.current.set(
      "quizQuestion.add",
      async (action, direction) => {
        const quizId = action.ids.quizId;
        const questionId = action.ids.questionId;
        if (!quizId || !questionId) {
          return { ok: false, reason: "Missing question reference." };
        }
        try {
          if (direction === "undo") {
            await quizzesService.deleteQuestion(quizId, questionId);
          } else {
            await quizzesService.restoreQuestion(quizId, questionId);
          }
          await queryClient.invalidateQueries({
            queryKey: quizKeys.detail(quizId),
          });
          return { ok: true };
        } catch (error) {
          return { ok: false, reason: getApiError(error).message };
        }
      },
    );

    serverRunnersRef.current.set(
      "codingExercise.delete",
      async (action, direction) => {
        const exerciseId = action.ids.exerciseId;
        if (!exerciseId) {
          return { ok: false, reason: "Missing lab reference." };
        }
        try {
          if (direction === "undo") {
            // The server kept the placements while the lab was deleted.
            await codingPracticeService.restoreExercise(exerciseId, {});
          } else {
            await codingPracticeService.deleteExercise(exerciseId);
          }
          await queryClient.invalidateQueries({ queryKey: codingKeys.all });
          void queryClient.invalidateQueries({
            queryKey: lessonNotesKeys.all,
          });
          return { ok: true };
        } catch (error) {
          return { ok: false, reason: getApiError(error).message };
        }
      },
    );

    serverRunnersRef.current.set(
      "lessonResource.delete",
      async (action, direction, mode) => {
        const courseId = action.ids.courseId;
        const resourceId = action.ids.resourceId;
        if (!courseId || !resourceId) {
          return { ok: false, reason: "Missing resource reference." };
        }
        const shouldRestore =
          mode === "add" ? direction === "redo" : direction === "undo";
        try {
          if (shouldRestore) {
            await coursesService.restoreLessonResource(courseId, resourceId);
          } else {
            await coursesService.deleteLessonResource(courseId, resourceId);
          }
          await queryClient.invalidateQueries({
            queryKey: courseKeys.editor(courseId),
          });
          void queryClient.invalidateQueries({
            queryKey: courseKeys.preview(courseId),
          });
          return { ok: true };
        } catch (error) {
          return { ok: false, reason: getApiError(error).message };
        }
      },
    );
  }, [queryClient]);

  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Writes the list now. A full storage drops the oldest typing steps (from
   * the list itself, so what is kept and what is shown stay one list) until
   * it fits; a browser that refuses storage keeps it in memory only. A write
   * that fails never leaves an older copy behind.
   */
  /** Steps gone from the list: their handlers go too. */
  const dropHandlersOutside = useCallback((list: PageHistoryState) => {
    if (liveCallbacksRef.current.size === 0) return;
    const kept = new Set([...list.past, ...list.future].map((step) => step.id));
    for (const id of [...liveCallbacksRef.current.keys()]) {
      if (kept.has(id)) continue;
      liveCallbacksRef.current.delete(id);
      promotedIdsRef.current.delete(id);
    }
  }, []);

  const persistNow = useCallback(() => {
    if (persistTimerRef.current !== null) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const key = storageKeyRef.current;
    if (!key || storageRefusedRef.current) return;
    let pendingApplies = Object.fromEntries(pendingAppliesRef.current);
    let current = stateRef.current;
    if (writePersistedTabHistory(key, { state: current, pendingApplies })) {
      return;
    }
    const empty = { state: createPageHistoryState(), pendingApplies: {} };
    // Refused even empty (private mode): memory only from now on.
    if (!writePersistedTabHistory(key, empty)) {
      storageRefusedRef.current = true;
      return;
    }
    // Full: the kept copy goes without the undos waiting for an editor
    // (memory keeps them, so one waiting for its page still lands), then
    // without the oldest typing.
    pendingApplies = {};
    let written = writePersistedTabHistory(key, {
      state: current,
      pendingApplies,
    });
    while (!written) {
      const typing = typingStepCount(current);
      if (typing === 0) break;
      current = dropOldestTyping(current, Math.ceil(typing / 2));
      written = writePersistedTabHistory(key, {
        state: current,
        pendingApplies,
      });
    }
    if (current !== stateRef.current) {
      stateRef.current = current;
      setState(current);
      dropHandlersOutside(current);
    }
  }, [dropHandlersOutside]);

  const schedulePersist = useCallback(() => {
    if (persistTimerRef.current !== null) return;
    persistTimerRef.current = setTimeout(persistNow, PERSIST_DELAY_MS);
  }, [persistNow]);

  // Leaving or hiding the tab writes what waits.
  useEffect(() => {
    const onHide = () => {
      if (persistTimerRef.current !== null) persistNow();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") onHide();
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      onHide();
    };
  }, [persistNow]);

  const commitState = useCallback(
    (updater: (prev: PageHistoryState) => PageHistoryState) => {
      const previous = stateRef.current;
      const next = updater(previous);
      if (next === previous) return next;
      stateRef.current = next;
      setState(next);
      schedulePersist();
      // Steps gone from the list (redo cleared, published passed, trimmed
      // at the cap): their handlers go too. A typing update (same lengths)
      // and a plain push remove nothing.
      const total = (list: PageHistoryState) =>
        list.past.length + list.future.length;
      const sameLengths =
        next.past.length === previous.past.length &&
        next.future.length === previous.future.length;
      if (
        next.future.length < previous.future.length ||
        (!sameLengths && total(next) <= total(previous))
      ) {
        dropHandlersOutside(next);
      }
      return next;
    },
    [dropHandlersOutside, schedulePersist],
  );

  const closeTypingBurst = useCallback((path?: string) => {
    const burst = burstRef.current;
    if (!burst) return;
    if (path && burst.path !== path) return;
    if (burst.timer !== null) clearTimeout(burst.timer);
    burstRef.current = null;
  }, []);

  useEffect(() => () => closeTypingBurst(), [closeTypingBurst]);

  /** An Undo waiting for its page that did not come (Stay, a new action). */
  const cancelAwaitingNavigation = useCallback(() => {
    const arrived = arrivedRef.current;
    if (arrived) {
      arrivedRef.current = null;
      if (arrivedTimerRef.current !== null)
        clearTimeout(arrivedTimerRef.current);
      if (pendingAppliesRef.current.delete(arrived.applyKey)) schedulePersist();
    }
    const awaiting = awaitingRef.current;
    if (!awaiting) return;
    // Arriving now: the move this Undo waited for is being made.
    if (routeBase(currentRouteRef.current) === awaiting.routeBase) return;
    awaitingRef.current = null;
    if (pendingAppliesRef.current.delete(awaiting.applyKey)) schedulePersist();
  }, [schedulePersist]);

  // Another signed-in user (or none): this tab's list was the last one's.
  // Sign-out also removes the kept copy (`isAccountSessionStorageKey`).
  const loadedUserRef = useRef(userId);
  useEffect(() => {
    if (loadedUserRef.current === userId) {
      if (userId)
        removeOtherPersistedHistories(
          HISTORY_STORAGE_PREFIX,
          historyStorageKey(userId),
        );
      return;
    }
    const previous = loadedUserRef.current;
    loadedUserRef.current = userId;
    if (persistTimerRef.current !== null) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    closeTypingBurst();
    generationRef.current += 1;
    awaitingRef.current = null;
    liveCallbacksRef.current.clear();
    promotedIdsRef.current.clear();
    recentValuesRef.current.clear();
    if (previous) {
      try {
        window.sessionStorage.removeItem(historyStorageKey(previous));
      } catch {
        // Storage unavailable: nothing was kept.
      }
    }
    const key = userId ? historyStorageKey(userId) : null;
    storageKeyRef.current = key;
    const persisted = key ? readPersistedTabHistory(key) : null;
    const next = persisted?.state ?? createPageHistoryState();
    pendingAppliesRef.current = new Map(
      Object.entries(persisted?.pendingApplies ?? {}),
    );
    loadedIdsRef.current = new Set(
      [...next.past, ...next.future].map((step) => step.id),
    );
    stateRef.current = next;
    setState(next);
    setSaid(null);
    if (userId) removeOtherPersistedHistories(HISTORY_STORAGE_PREFIX, key);
  }, [closeTypingBurst, userId]);

  // Changing route closes any active typing burst so the next box starts
  // fresh, ends an Undo that waited for this move, and drops values waiting
  // for an editor of a page left behind.
  useEffect(() => {
    closeTypingBurst();
    const here = routeBase(`${location.pathname}${location.search}`);
    const awaiting = awaitingRef.current;
    awaitingRef.current = null;
    // A wait on another page ends with the page.
    if (arrivedRef.current && arrivedRef.current.routeBase !== here) {
      arrivedRef.current = null;
      if (arrivedTimerRef.current !== null)
        clearTimeout(arrivedTimerRef.current);
    }
    if (awaiting && awaiting.routeBase === here) {
      // "Undid" only once an editor here takes the value
      // (`consumePendingApply`); nothing takes it in time: say so.
      arrivedRef.current = awaiting;
      if (arrivedTimerRef.current !== null)
        clearTimeout(arrivedTimerRef.current);
      arrivedTimerRef.current = setTimeout(() => {
        arrivedTimerRef.current = null;
        if (arrivedRef.current !== awaiting) return;
        arrivedRef.current = null;
        if (pendingAppliesRef.current.delete(awaiting.applyKey))
          schedulePersist();
        setSaid(`Open ${awaiting.label} first to ${awaiting.direction} it.`);
      }, ARRIVAL_WAIT_MS);
    } else if (awaiting) {
      // The move landed somewhere else (a redirect, a lesson gone).
      setSaid(`Couldn't open the page of ${awaiting.label}.`);
    }
    let dropped = false;
    for (const key of [...pendingAppliesRef.current.keys()]) {
      if (!key.startsWith(`${here}|`)) {
        pendingAppliesRef.current.delete(key);
        dropped = true;
      }
    }
    if (dropped) schedulePersist();
  }, [
    closeTypingBurst,
    commitState,
    location.pathname,
    location.search,
    schedulePersist,
  ]);

  const rememberRecent = useCallback(
    (key: string, before: unknown, after: unknown) => {
      recentValuesRef.current.set(key, { before, after });
    },
    [],
  );

  // New input from the person: what comes next is a new change, not a copy.
  useEffect(() => {
    const forget = () => {
      if (recentValuesRef.current.size > 0) recentValuesRef.current.clear();
    };
    window.addEventListener("keydown", forget, true);
    window.addEventListener("pointerdown", forget, true);
    return () => {
      window.removeEventListener("keydown", forget, true);
      window.removeEventListener("pointerdown", forget, true);
    };
  }, []);

  const recordValueChange = useCallback(
    ({
      path,
      label,
      part,
      thing,
      isTyping,
      before,
      after,
    }: {
      path: string;
      label: string;
      part: string;
      thing?: HistoryThing;
      isTyping: boolean;
      before: unknown;
      after: unknown;
    }) => {
      cancelAwaitingNavigation();
      const route = currentRouteRef.current;
      // A newer change of this box: an older undo waiting for it is void.
      if (pendingAppliesRef.current.delete(pendingApplyKey(route, path)))
        schedulePersist();
      const burst = burstRef.current;
      if (
        isTyping &&
        burst &&
        burst.path === path &&
        burst.route === route &&
        stateRef.current.past.at(-1)?.id === burst.stepId
      ) {
        if (burst.timer !== null) clearTimeout(burst.timer);
        burst.timer = setTimeout(() => {
          if (burstRef.current?.stepId === burst.stepId) {
            burstRef.current = null;
          }
        }, TEXT_BURST_MS);
        commitState((prev) => updateLatestValue(prev, burst.stepId, after));
        rememberRecent(`${routeBase(route)}|${path}`, before, after);
        return;
      }

      if (sameValue(before, after)) return;
      // Two editors of one value (the Quiz part and the note's panel) both
      // see one edit, in the same commit: it is one step, whichever of them
      // recorded it first, even when that edit changed several values.
      const recentKey = `${routeBase(route)}|${path}`;
      const recent = recentValuesRef.current.get(recentKey);
      if (
        recent &&
        sameValue(recent.before, before) &&
        sameValue(recent.after, after)
      ) {
        return;
      }
      rememberRecent(recentKey, before, after);

      closeTypingBurst();
      // A new step: the next Undo is about it, so "open it first" asks anew,
      // and the line about the last Undo goes.
      askedToOpenRef.current = null;
      setSaid(null);
      const id = nextStepId();
      const step: HistoryStep = {
        kind: "value",
        id,
        label,
        part,
        route,
        path,
        thing,
        isTyping,
        before,
        after,
      };
      commitState((prev) => pushHistory(prev, step));

      if (isTyping) {
        const timer = setTimeout(() => {
          if (burstRef.current?.stepId === id) {
            burstRef.current = null;
          }
        }, TEXT_BURST_MS);
        burstRef.current = { stepId: id, path, route, timer };
      }
    },
    [
      cancelAwaitingNavigation,
      closeTypingBurst,
      commitState,
      rememberRecent,
      schedulePersist,
    ],
  );

  const pushStep = useCallback(
    (step: HistoryStep, live: LiveStepHandlers) => {
      cancelAwaitingNavigation();
      closeTypingBurst();
      askedToOpenRef.current = null;
      setSaid(null);
      liveCallbacksRef.current.set(step.id, live);
      commitState((prev) => pushHistory(prev, step));
      return step.id;
    },
    [cancelAwaitingNavigation, closeTypingBurst, commitState],
  );

  const push = useCallback(
    (input: PushHistoryStepInput) =>
      pushStep(
        {
          kind: "notes",
          id: nextStepId(),
          label: input.label,
          part: input.part,
          route: input.route ?? currentRouteRef.current,
          path: input.path,
          thing: input.thing,
          isTyping: true,
        },
        { undo: input.undo, redo: input.redo },
      ),
    [pushStep],
  );

  const pushAdd = useCallback(
    (input: PushAddInput) =>
      pushStep(
        {
          kind: "server",
          mode: "add",
          id: nextStepId(),
          label: input.label,
          part: input.part,
          route: input.route ?? currentRouteRef.current,
          path: input.path,
          thing: input.thing,
          action: input.action,
        },
        { undo: input.remove, redo: input.restore },
      ),
    [pushStep],
  );

  const pushSavedDelete = useCallback(
    (input: PushSavedDeleteInput) =>
      pushStep(
        {
          kind: "server",
          mode: "savedDelete",
          id: nextStepId(),
          label: input.label,
          part: input.part,
          route: input.route ?? currentRouteRef.current,
          path: input.path,
          thing: input.thing,
          action: input.action,
        },
        { undo: input.restore, redo: input.remove },
      ),
    [pushStep],
  );

  const pushPendingDelete = useCallback(
    (input: PushPendingDeleteInput) =>
      pushStep(
        {
          kind: "pendingDelete",
          deleteKey: input.deleteKey,
          id: nextStepId(),
          label: input.label,
          part: input.part,
          route: input.route ?? currentRouteRef.current,
          thing: input.thing,
        },
        // Undo goes through the page's queue (see `applyStep`).
        { undo: () => false, redo: input.requeue },
      ),
    [pushStep],
  );

  const finalize = useCallback(
    (thing: HistoryThing, label?: string) => {
      closeTypingBurst();
      commitState((prev) => finalizeHistory(prev, thing, label));
    },
    [closeTypingBurst, commitState],
  );

  const activeSave = useCallback(
    () => activeSavesRef.current.at(-1) ?? null,
    [],
  );

  const applyStep = useCallback(
    async (
      step: HistoryStep,
      direction: "undo" | "redo",
    ): Promise<StepResult> => {
      const current = currentRouteRef.current;
      const here = routeBase(step.route) === routeBase(current);
      const offScreen = step.route !== current;
      const did = `${direction === "undo" ? "Undid" : "Redid"}: ${step.label}`;
      const gone = goneStepMessage(step.label, direction);
      // Another user signed in while this waited: don't move their page.
      const generation = generationRef.current;
      const stale = () => generationRef.current !== generation;

      if (step.kind === "value") {
        if (!step.path) return { kind: "done" };
        const nextValue = direction === "undo" ? step.before : step.after;
        const key = pendingApplyKey(step.route, step.path);
        const owners = valueOwnersRef.current.get(key);
        if (!here || (offScreen && !owners?.size)) {
          // Moves page first; the step moves (and says so) when it arrives.
          // "Stay" on the leave question leaves everything as it was.
          pendingAppliesRef.current.set(key, nextValue);
          awaitingRef.current = {
            stepId: step.id,
            direction,
            routeBase: routeBase(step.route),
            applyKey: key,
            label: step.label,
            path: step.path,
          };
          void navigate(step.route, { state: HISTORY_MOVE_STATE });
          return { kind: "awaiting" };
        }
        if (!owners?.size) {
          // Its editor is closed on this page (a question not open). Saying
          // "Undid" now would let Save send the value that was undone, so
          // the step waits, where it is, for its editor: once. Pressed
          // again with still no editor (its id changed when a published
          // quiz was copied, or it was removed), it can never be done here
          // and must not block every older step.
          if (askedToOpenRef.current === step.id) {
            askedToOpenRef.current = null;
            return { kind: "skip", said: gone };
          }
          askedToOpenRef.current = step.id;
          return {
            kind: "retry",
            said: `Open ${step.label} first to ${direction} it.`,
          };
        }
        if (askedToOpenRef.current === step.id) askedToOpenRef.current = null;
        pendingAppliesRef.current.delete(key);
        for (const owner of [...owners]) owner.apply(nextValue);
        if (offScreen) void navigate(step.route, { state: HISTORY_MOVE_STATE });
        flashEditPath(step.path);
        return offScreen ? { kind: "done", said: did } : { kind: "done" };
      }

      if (step.kind === "pendingDelete") {
        if (direction === "undo") {
          // Being sent: the step stays, and becomes a restore once sent.
          if (here && activeSave()?.isSendingDelete(step.deleteKey))
            return { kind: "retry", said: SENDING_DELETE_MESSAGE };
          const cancelled =
            here && (activeSave()?.cancelDelete(step.deleteKey) ?? false);
          if (!cancelled) return { kind: "skip", said: UNSENT_DELETE_MESSAGE };
        } else {
          const live = liveCallbacksRef.current.get(step.id);
          if (!live || !here) return { kind: "skip", said: gone };
          await live.redo();
          if (stale()) return { kind: "done" };
        }
        if (offScreen) void navigate(step.route, { state: HISTORY_MOVE_STATE });
        return { kind: "done" };
      }

      const live = liveCallbacksRef.current.get(step.id);

      if (step.kind === "notes") {
        if (!live) {
          return {
            kind: "skip",
            said: loadedIdsRef.current.has(step.id)
              ? RELOAD_NOTES_MESSAGE
              : gone,
          };
        }
        const outcome = liveOutcome(
          await (direction === "undo" ? live.undo() : live.redo()),
        );
        if (stale()) return { kind: "done" };
        if (outcome === "nothing" || !outcome.ok) {
          return { kind: "skip", said: gone };
        }
        if (offScreen) void navigate(step.route, { state: HISTORY_MOVE_STATE });
        if (offScreen) flashEditPath(step.path);
        return { kind: "done" };
      }

      // Server step (add or savedDelete): the mounted page's handlers, else
      // the runner for its data. Neither: it can't be done here.
      let outcome: SaveOutcome | "nothing" = "nothing";
      try {
        if (live) {
          outcome = liveOutcome(
            await (direction === "undo" ? live.undo() : live.redo()),
          );
        }
        if (outcome === "nothing" && step.action) {
          const runner = serverRunnersRef.current.get(step.action.kind);
          if (runner) {
            outcome = await runner(step.action, direction, step.mode);
            // Runners may update the step's data (a new `deletedAt`).
            schedulePersist();
          }
        }
      } catch (error) {
        outcome = { ok: false, reason: getApiError(error).message };
      }
      if (stale()) return { kind: "done" };
      if (outcome === "nothing") return { kind: "skip", said: gone };
      if (!outcome.ok) return { kind: "retry", said: outcome.reason };
      if (offScreen) void navigate(step.route, { state: HISTORY_MOVE_STATE });
      if (step.mode === "savedDelete" && direction === "undo") {
        return { kind: "done", said: `Restored ${step.label}.` };
      }
      return offScreen ? { kind: "done", said: did } : { kind: "done" };
    },
    [activeSave, navigate, schedulePersist],
  );

  /**
   * Undo or redo, one press: steps that can never be done here (an editor
   * gone, a delete never sent) are dropped with their line and the next is
   * tried; a step that failed stays to be tried again.
   */
  const run = useCallback(
    async (direction: "undo" | "redo") => {
      if (busyRef.current) return;
      closeTypingBurst();
      cancelAwaitingNavigation();
      setSaid(null);
      busyRef.current = true;
      const generation = generationRef.current;
      const lines: string[] = [];
      const say = () => {
        if (generationRef.current !== generation) return;
        setSaid(lines.length > 0 ? lines.join(" ") : null);
      };
      try {
        while (true) {
          let step: HistoryStep;
          // Where an undone step sat in the past: edits made while it runs
          // go above it, and a new edit clears the redo list.
          let below = 0;
          if (direction === "undo") {
            const decision = undoHistory(stateRef.current);
            const passed = passedMessage(decision.passed);
            if (passed) lines.push(passed);
            commitState(() => decision.state);
            if (decision.status === "empty") return say();
            step = decision.step;
            below = decision.state.past.length;
          } else {
            const decision = redoHistory(stateRef.current);
            if (decision.status === "empty") return say();
            commitState(() => decision.state);
            step = decision.step;
          }
          const result = await applyStep(step, direction);
          // Another user signed in meanwhile: this list is not theirs.
          if (generationRef.current !== generation) return;
          // Where the step went on the way (optimistically moved above).
          const takeBack = () =>
            commitState((prev) => {
              const moved = direction === "undo" ? prev.future : prev.past;
              const found = moved.find((candidate) => candidate.id === step.id);
              if (!found) {
                // Cleared by an edit made meanwhile: an undo that failed is
                // put back where it was, under the new edits.
                if (direction !== "undo") return prev;
                const past = [...prev.past];
                past.splice(below, 0, step);
                return { ...prev, past };
              }
              const left = moved.filter((candidate) => candidate !== found);
              return direction === "undo"
                ? { past: [...prev.past, found], future: left }
                : { past: left, future: [...prev.future, found] };
            });
          if (result.kind === "done") {
            if (result.said) lines.push(result.said);
            return say();
          }
          if (result.kind === "awaiting") {
            takeBack();
            return say();
          }
          if (result.kind === "retry") {
            takeBack();
            lines.push(result.said);
            return say();
          }
          // Skip: it can never be done here, so it leaves the list.
          lines.push(result.said);
          liveCallbacksRef.current.delete(step.id);
          commitState((prev) =>
            direction === "undo"
              ? {
                  ...prev,
                  future: prev.future.filter((s) => s.id !== step.id),
                }
              : { ...prev, past: prev.past.filter((s) => s.id !== step.id) },
          );
        }
      } finally {
        busyRef.current = false;
      }
    },
    [applyStep, cancelAwaitingNavigation, closeTypingBurst, commitState],
  );

  const runUndo = useCallback(() => run("undo"), [run]);
  const runRedo = useCallback(() => run("redo"), [run]);

  // The keys belong to a page with one Save (`PageSaveProvider`); elsewhere
  // (Edit course until it has one) every box keeps its own undo.
  useEditorKeys({
    isActive: () => activeSavesRef.current.length > 0,
    isBlocked: () => activeSave()?.isAsking() ?? false,
    onUndo: runUndo,
    onRedo: runRedo,
    onSave: async () => {
      closeTypingBurst();
      await activeSave()?.save();
    },
  });

  const internals = useMemo<TabHistoryInternals>(
    () => ({
      recordValueChange,
      closeTypingBurst,
      registerValueOwner(path, owner) {
        const key = pendingApplyKey(owner.route, path);
        const owners = valueOwnersRef.current.get(key) ?? new Set();
        owners.add(owner);
        valueOwnersRef.current.set(key, owners);
        return () => {
          owners.delete(owner);
          if (owners.size === 0 && valueOwnersRef.current.get(key) === owners)
            valueOwnersRef.current.delete(key);
        };
      },
      consumePendingApply(path) {
        const key = pendingApplyKey(currentRouteRef.current, path);
        if (!pendingAppliesRef.current.has(key)) return { found: false };
        const value = pendingAppliesRef.current.get(key);
        pendingAppliesRef.current.delete(key);
        schedulePersist();
        // The Undo that moved page lands now: its step moves and says so.
        // An editor ready at mount takes it before the provider's route
        // effect notes the arrival (a child's effects run first): the
        // awaited step is that arrival.
        const awaiting = awaitingRef.current;
        const arrived =
          arrivedRef.current?.applyKey === key
            ? arrivedRef.current
            : awaiting?.applyKey === key &&
                awaiting.routeBase === routeBase(currentRouteRef.current)
              ? awaiting
              : null;
        if (arrived) {
          if (arrived === awaiting) awaitingRef.current = null;
          arrivedRef.current = null;
          if (arrivedTimerRef.current !== null)
            clearTimeout(arrivedTimerRef.current);
          const { stepId, direction, label } = arrived;
          commitState((prev) => {
            const from = direction === "undo" ? prev.past : prev.future;
            const step = from.find((candidate) => candidate.id === stepId);
            if (!step) return prev;
            const left = from.filter((candidate) => candidate.id !== stepId);
            return direction === "undo"
              ? { past: left, future: [...prev.future, step] }
              : { past: [...prev.past, step], future: left };
          });
          flashEditPath(arrived.path);
          setSaid(`${direction === "undo" ? "Undid" : "Redid"}: ${label}`);
        }
        return { found: true, value };
      },
      registerActiveSave(save) {
        activeSavesRef.current = [...activeSavesRef.current, save];
        return () => {
          activeSavesRef.current = activeSavesRef.current.filter(
            (registered) => registered !== save,
          );
        };
      },
      registerServerRunner(kind, runner) {
        serverRunnersRef.current.set(kind, runner);
        return () => {
          if (serverRunnersRef.current.get(kind) === runner) {
            serverRunnersRef.current.delete(kind);
          }
        };
      },
      promotePendingDelete(deleteKey, input) {
        let matchedId: string | null = null;
        commitState((prev) => {
          let changed = false;
          const past = prev.past.map((step) => {
            if (step.kind === "pendingDelete" && step.deleteKey === deleteKey) {
              changed = true;
              matchedId = step.id;
              return {
                kind: "server" as const,
                mode: "savedDelete" as const,
                id: step.id,
                label: step.label,
                part: step.part,
                route: step.route,
                thing: step.thing,
                finalized: step.finalized,
                finalizedLabel: step.finalizedLabel,
                action: input.action,
              };
            }
            return step;
          });
          return changed ? { ...prev, past } : prev;
        });
        if (matchedId) {
          const id = matchedId;
          const refresh = (outcome: SaveOutcome) => {
            const fresh = outcome.ok ? input.actionOf?.() : undefined;
            const { past, future } = stateRef.current;
            const step = [...past, ...future].find((one) => one.id === id);
            if (fresh && step?.kind === "server") {
              // Same in-place update as the runners make.
              (step as { action?: ServerActionDescriptor }).action = fresh;
              schedulePersist();
            }
            return outcome;
          };
          liveCallbacksRef.current.set(id, {
            undo: () => input.restore().then(refresh),
            redo: () => input.remove().then(refresh),
          });
          promotedIdsRef.current.add(matchedId);
        }
        return matchedId;
      },
      dropLive(stepIds, includePromoted = false) {
        for (const id of stepIds) {
          if (!includePromoted && promotedIdsRef.current.has(id)) continue;
          liveCallbacksRef.current.delete(id);
          promotedIdsRef.current.delete(id);
        }
      },
      cancelAwaitingNavigation,
      bringBackPendingDelete(deleteKey) {
        commitState((prev) => {
          const index = prev.past.findLastIndex(
            (step) =>
              step.kind === "pendingDelete" && step.deleteKey === deleteKey,
          );
          if (index === -1) return prev;
          const step = prev.past[index]!;
          const past = prev.past.filter((_, at) => at !== index);
          return index === prev.past.length - 1
            ? { past, future: [...prev.future, step] }
            : { ...prev, past };
        });
      },
    }),
    [
      cancelAwaitingNavigation,
      closeTypingBurst,
      commitState,
      recordValueChange,
      schedulePersist,
    ],
  );

  const nextUndo = nextUndoable(state);
  const topRedo = state.future.at(-1);
  const value = useMemo<PageHistoryContextValue>(
    () => ({
      canUndo: nextUndo !== undefined,
      canRedo: topRedo !== undefined,
      undoLabel: nextUndo ? `Undo: ${nextUndo.label}` : null,
      redoLabel: topRedo ? `Redo: ${topRedo.label}` : null,
      undo: runUndo,
      redo: runRedo,
      push,
      pushAdd,
      pushSavedDelete,
      pushPendingDelete,
      finalize,
      said,
    }),
    [
      finalize,
      nextUndo,
      push,
      pushAdd,
      pushPendingDelete,
      pushSavedDelete,
      runRedo,
      runUndo,
      said,
      topRedo,
    ],
  );

  return (
    <TabHistoryInternalsContext.Provider value={internals}>
      <PageHistoryContext.Provider value={value}>
        {children}
      </PageHistoryContext.Provider>
    </TabHistoryInternalsContext.Provider>
  );
}

/** Alias kept for page-scoped tests; both read/write the tab's history. */
export const PageHistoryProvider = TabHistoryProvider;
