import { NO_EDITS, type ImageEdits } from "./types.ts";

/** Steps kept for Undo. */
export const MAX_STEPS = 200;

/** One file's edits, with what Undo and Redo go back and forth to. */
export interface EditHistory<T = ImageEdits> {
  past: T[];
  present: T;
  future: T[];
  /** Steps of the same gesture (a slider being dragged) are one. */
  mergeKey: string | null;
}

export function newHistory<T>(present: T): EditHistory<T> {
  return { past: [], present, future: [], mergeKey: null };
}

export const EMPTY_HISTORY: EditHistory = newHistory(NO_EDITS);

/** Adds a step. With the last step's `mergeKey` it becomes part of it. */
export function commit<T>(
  history: EditHistory<T>,
  next: T,
  mergeKey: string | null = null,
): EditHistory<T> {
  if (next === history.present) return history;
  const merges = mergeKey !== null && mergeKey === history.mergeKey;
  return {
    past: merges
      ? history.past
      : [...history.past, history.present].slice(-MAX_STEPS),
    present: next,
    future: [],
    mergeKey,
  };
}

/** Ends the current gesture: the next step is one of its own. */
export function sealStep<T>(history: EditHistory<T>): EditHistory<T> {
  return history.mergeKey === null ? history : { ...history, mergeKey: null };
}

export function canUndo<T>(history: EditHistory<T>): boolean {
  return history.past.length > 0;
}

export function canRedo<T>(history: EditHistory<T>): boolean {
  return history.future.length > 0;
}

export function undo<T>(history: EditHistory<T>): EditHistory<T> {
  const previous = history.past.at(-1);
  if (previous === undefined) return history;
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
    mergeKey: null,
  };
}

export function redo<T>(history: EditHistory<T>): EditHistory<T> {
  const [next, ...rest] = history.future;
  if (next === undefined) return history;
  return {
    past: [...history.past, history.present],
    present: next,
    future: rest,
    mergeKey: null,
  };
}
