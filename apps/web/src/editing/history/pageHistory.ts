import type { SaveOutcome } from "../save";

/** Safety cap for the tab-wide history; only oldest typing steps drop. */
export const MAX_HISTORY_STEPS = 5_000;
/** Quiet pause (ms) that closes a typing burst and starts a new undo step. */
export const TEXT_BURST_MS = 1_000;

export const RELOAD_NOTES_MESSAGE =
  "Can't undo notes typing from before the reload";
export const UNSENT_DELETE_MESSAGE = "Nothing to undo: it was never deleted.";

/**
 * What a step belongs to, scoped by the thing's id: `quiz:<quizId>`,
 * `lab:<exerciseId>`, `notes:<lessonId>`. Publishing one thing ends Undo for
 * that thing's steps only (`finalize`), so a bare kind ("notes") is refused.
 */
export type HistoryThing = `${string}:${string}`;

/** "Can't undo past publishing the quiz" */
export function publishBlockMessage(label: string): string {
  return `Can't undo past publishing ${label}`;
}

/** "Can't undo Question 2 prompt here any more" */
export function goneStepMessage(
  label: string,
  direction: "undo" | "redo",
): string {
  return `Can't ${direction} ${label} here any more`;
}

/** Words for a published thing when its publisher gave none. */
function publishedThingLabel(thing: string): string {
  const kind = thing.split(":", 1)[0];
  if (kind === "quiz") return "the quiz";
  if (kind === "lab") return "the lab";
  if (kind === "notes") return "the notes";
  return "it";
}

/** Serializable server action descriptor for add and saved-delete steps. */
export interface ServerActionDescriptor {
  kind: string;
  ids: Record<string, string>;
  body?: unknown;
}

interface BaseHistoryStep {
  id: string;
  label: string;
  part: string;
  /** Pathname + search (`?part=`) where the step happened. */
  route: string;
  path?: string;
  /** The thing it belongs to, for publish finalization (`quiz:<id>`). */
  thing?: HistoryThing;
  /** Marked true when the step's `thing` is published. */
  finalized?: boolean;
  /** Words for the published thing, for the line Undo shows past it. */
  finalizedLabel?: string;
}

export interface ValueHistoryStep extends BaseHistoryStep {
  kind: "value";
  isTyping: boolean;
  before: unknown;
  after: unknown;
}

export interface NotesHistoryStep extends BaseHistoryStep {
  kind: "notes";
  isTyping: true;
}

export interface PendingDeleteHistoryStep extends BaseHistoryStep {
  kind: "pendingDelete";
  deleteKey: string;
}

export interface ServerHistoryStep extends BaseHistoryStep {
  kind: "server";
  mode: "add" | "savedDelete";
  action?: ServerActionDescriptor;
}

export type HistoryStep =
  | ValueHistoryStep
  | NotesHistoryStep
  | PendingDeleteHistoryStep
  | ServerHistoryStep;

/**
 * What a live step handler answers. `false` (or `{ ok: false }`) means it
 * did nothing: the editor it belonged to is gone or has nothing left.
 */
export type LiveStepResult = void | boolean | SaveOutcome;

/** Caller-supplied input when pushing a custom or notes step. */
export interface PushHistoryStepInput {
  label: string;
  part: string;
  route?: string;
  path?: string;
  thing?: HistoryThing;
  kind?: "notes";
  undo: () => LiveStepResult | Promise<LiveStepResult>;
  redo: () => LiveStepResult | Promise<LiveStepResult>;
}

export interface PushAddInput {
  label: string;
  part: string;
  route?: string;
  path?: string;
  thing?: HistoryThing;
  action?: ServerActionDescriptor;
  remove: () => Promise<SaveOutcome>;
  restore: () => Promise<SaveOutcome>;
}

export interface PushSavedDeleteInput {
  label: string;
  part: string;
  route?: string;
  path?: string;
  thing?: HistoryThing;
  action?: ServerActionDescriptor;
  restore: () => Promise<SaveOutcome>;
  remove: () => Promise<SaveOutcome>;
}

export interface PushPendingDeleteInput {
  deleteKey: string;
  label: string;
  part: string;
  route?: string;
  thing?: HistoryThing;
  /**
   * Not called: Undo takes the delete off the page's own queue by
   * `deleteKey`, so a delete left behind on another page (or after Leave)
   * says "Nothing to undo: it was never deleted."
   */
  cancel?: () => void;
  requeue: () => void;
}

export interface PageHistoryState {
  past: HistoryStep[];
  future: HistoryStep[];
}

export function createPageHistoryState(): PageHistoryState {
  return { past: [], future: [] };
}

/** True for steps that can be trimmed first if history exceeds `MAX_HISTORY_STEPS`. */
function isTypingStep(step: HistoryStep): boolean {
  return (step.kind === "value" && step.isTyping) || step.kind === "notes";
}

/** Drops up to `count` of the oldest typing steps from `past`. */
export function dropOldestTyping(
  state: PageHistoryState,
  count: number,
): PageHistoryState {
  if (count <= 0) return state;
  let left = count;
  const past = state.past.filter((step) => {
    if (left > 0 && isTypingStep(step)) {
      left -= 1;
      return false;
    }
    return true;
  });
  return past.length === state.past.length ? state : { ...state, past };
}

/** How many typing steps `past` holds (what a full storage may drop). */
export function typingStepCount(state: PageHistoryState): number {
  return state.past.filter(isTypingStep).length;
}

/**
 * Appends `step`, clears `future`, and trims only the oldest typing steps
 * if `past` exceeds `MAX_HISTORY_STEPS` (adds and deletes are kept).
 */
export function push(
  state: PageHistoryState,
  step: HistoryStep,
): PageHistoryState {
  const grown = { past: [...state.past, step], future: [] };
  return dropOldestTyping(grown, grown.past.length - MAX_HISTORY_STEPS);
}

/** Updates `after` on the latest value step while a typing burst is open. */
export function updateLatestValue(
  state: PageHistoryState,
  stepId: string,
  after: unknown,
): PageHistoryState {
  const top = state.past.at(-1);
  if (!top || top.id !== stepId || top.kind !== "value") return state;
  const past = [...state.past];
  past[past.length - 1] = { ...top, after };
  return { ...state, past };
}

/** The newest step Undo would act on: published things' steps are passed. */
export function nextUndoable(state: PageHistoryState): HistoryStep | undefined {
  for (let i = state.past.length - 1; i >= 0; i -= 1) {
    const step = state.past[i]!;
    if (!step.finalized) return step;
  }
  return undefined;
}

export type UndoDecision =
  | {
      status: "empty";
      state: PageHistoryState;
      /** Published steps dropped on the way (they can never be undone). */
      passed: HistoryStep[];
    }
  | {
      status: "ok";
      state: PageHistoryState;
      step: HistoryStep;
      passed: HistoryStep[];
    };

/**
 * Takes the newest step off `past` onto `future`. Steps of a thing
 * published since (finalized) are dropped on the way: only that thing's
 * steps end, and every older step stays undoable.
 */
export function undo(state: PageHistoryState): UndoDecision {
  const past = [...state.past];
  const passed: HistoryStep[] = [];
  while (past.at(-1)?.finalized) passed.push(past.pop()!);
  const top = past.pop();
  if (!top) return { status: "empty", state: { ...state, past }, passed };
  const future = [...state.future, top];
  return { status: "ok", state: { past, future }, step: top, passed };
}

/** The line shown when Undo passes a published thing's steps. */
export function passedMessage(passed: readonly HistoryStep[]): string | null {
  // Each published thing once, in the order passed: "the quiz and the lab".
  const labels = [
    ...new Set(
      passed.map(
        (step) => step.finalizedLabel ?? publishedThingLabel(step.thing ?? ""),
      ),
    ),
  ];
  const last = labels.pop();
  if (last === undefined) return null;
  const named = labels.length === 0 ? last : `${labels.join(", ")} and ${last}`;
  return publishBlockMessage(named);
}

export type RedoDecision =
  | { status: "empty"; state: PageHistoryState }
  | { status: "ok"; state: PageHistoryState; step: HistoryStep };

export function redo(state: PageHistoryState): RedoDecision {
  const top = state.future.at(-1);
  if (!top) return { status: "empty", state };
  const future = state.future.slice(0, -1);
  const past = [...state.past, top];
  return { status: "ok", state: { past, future }, step: top };
}

/**
 * Marks the past steps of `thing` as published: Undo passes them with
 * "Can't undo past publishing <label>". Its redo steps go. Steps on every
 * other thing stay as they are.
 */
export function finalize(
  state: PageHistoryState,
  thing: HistoryThing,
  label?: string,
): PageHistoryState {
  let changed = false;
  const past = state.past.map((step) => {
    if (step.thing === thing && !step.finalized) {
      changed = true;
      return {
        ...step,
        finalized: true,
        ...(label ? { finalizedLabel: label } : {}),
      };
    }
    return step;
  });
  const future = state.future.filter((step) => step.thing !== thing);
  if (!changed && future.length === state.future.length) return state;
  return { past, future };
}

export interface PersistedTabHistory {
  state: PageHistoryState;
  pendingApplies: Record<string, unknown>;
}

function isStepLike(value: unknown): value is HistoryStep {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<HistoryStep>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.label === "string" &&
    typeof candidate.part === "string" &&
    typeof candidate.route === "string" &&
    typeof candidate.kind === "string"
  );
}

export function readPersistedTabHistory(
  storageKey: string,
): PersistedTabHistory | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedTabHistory>;
    const past = Array.isArray(parsed.state?.past)
      ? parsed.state.past.filter(isStepLike)
      : [];
    const future = Array.isArray(parsed.state?.future)
      ? parsed.state.future.filter(isStepLike)
      : [];
    const pendingApplies =
      parsed.pendingApplies && typeof parsed.pendingApplies === "object"
        ? (parsed.pendingApplies as Record<string, unknown>)
        : {};
    return {
      state: { past, future },
      pendingApplies,
    };
  } catch {
    return null;
  }
}

/**
 * Writes the list. False when the browser refused it (full, private mode);
 * the key is then removed, so a reload never reads back an older copy.
 */
export function writePersistedTabHistory(
  storageKey: string,
  data: PersistedTabHistory,
): boolean {
  if (typeof window === "undefined") return true;
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(data));
    return true;
  } catch {
    try {
      window.sessionStorage.removeItem(storageKey);
    } catch {
      // Storage unavailable: nothing was kept to read back.
    }
    return false;
  }
}

/** Removes every kept list but `keepKey` (other users, older tab ids). */
export function removeOtherPersistedHistories(
  prefix: string,
  keepKey: string | null,
): void {
  if (typeof window === "undefined") return;
  try {
    const storage = window.sessionStorage;
    const stale: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith(prefix) && key !== keepKey) stale.push(key);
    }
    for (const key of stale) storage.removeItem(key);
  } catch {
    // Storage unavailable: nothing to remove.
  }
}
