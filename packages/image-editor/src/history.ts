import { NO_EDITS, type ImageEdits } from "./types.ts";

/** Steps kept for Undo. */
export const MAX_STEPS = 200;

/** One picture's edits, with what Undo and Redo go back and forth to. */
export interface EditHistory {
  past: ImageEdits[];
  present: ImageEdits;
  future: ImageEdits[];
  /** Steps of the same gesture (a slider being dragged) are one. */
  mergeKey: string | null;
}

export const EMPTY_HISTORY: EditHistory = {
  past: [],
  present: NO_EDITS,
  future: [],
  mergeKey: null,
};

/** Adds a step. With the last step's `mergeKey` it becomes part of it. */
export function commit(
  history: EditHistory,
  next: ImageEdits,
  mergeKey: string | null = null,
): EditHistory {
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
export function sealStep(history: EditHistory): EditHistory {
  return history.mergeKey === null ? history : { ...history, mergeKey: null };
}

export function canUndo(history: EditHistory): boolean {
  return history.past.length > 0;
}

export function canRedo(history: EditHistory): boolean {
  return history.future.length > 0;
}

export function undo(history: EditHistory): EditHistory {
  const previous = history.past.at(-1);
  if (!previous) return history;
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
    mergeKey: null,
  };
}

export function redo(history: EditHistory): EditHistory {
  const [next, ...rest] = history.future;
  if (!next) return history;
  return {
    past: [...history.past, history.present],
    present: next,
    future: rest,
    mergeKey: null,
  };
}
