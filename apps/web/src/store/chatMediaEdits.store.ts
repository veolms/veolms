import type { EditHistory, ImageEdits, VideoEdits } from "@veolms/image-editor";
import { useCallback, useSyncExternalStore } from "react";

/**
 * What was done to the photos and videos picked for a message, by file, for
 * as long as they are picked (they stay with their chat's draft, like the
 * files themselves). Kept out of the message box's state, so moving a
 * slider draws the picture again and nothing else.
 */
export interface MediaEditState {
  image: EditHistory<ImageEdits> | null;
  video: EditHistory<VideoEdits> | null;
  /** A small picture of the result, for the strip and the sent bubble. */
  previewUrl: string | null;
  /** The edits `previewUrl` shows (it follows them a moment later). */
  previewOf: ImageEdits | null;
}

const EMPTY: MediaEditState = {
  image: null,
  video: null,
  previewUrl: null,
  previewOf: null,
};

const states = new Map<string, MediaEditState>();
const listeners = new Map<string, Set<() => void>>();
const anyListeners = new Set<(localId: string) => void>();

export const chatMediaEdits = {
  get(localId: string): MediaEditState {
    return states.get(localId) ?? EMPTY;
  },
  set(localId: string, change: Partial<MediaEditState>) {
    states.set(localId, { ...chatMediaEdits.get(localId), ...change });
    for (const listener of listeners.get(localId) ?? []) listener();
    if (change.image || change.video) {
      for (const listener of anyListeners) listener(localId);
    }
  },
  /** Told of every edit to any file (the drafts keep them on the device). */
  onChange(listener: (localId: string) => void) {
    anyListeners.add(listener);
  },
  /** The file was removed or sent. `keepPreview`: the bubble shows it now. */
  forget(localId: string, keepPreview = false) {
    const state = states.get(localId);
    if (!state) return;
    states.delete(localId);
    if (state.previewUrl && !keepPreview) URL.revokeObjectURL(state.previewUrl);
    for (const listener of listeners.get(localId) ?? []) listener();
  },
};

export function forgetChatMediaEdits() {
  for (const localId of [...states.keys()]) chatMediaEdits.forget(localId);
}

export function useMediaEdits(localId: string): MediaEditState {
  const subscribe = useCallback(
    (listener: () => void) => {
      const set = listeners.get(localId) ?? new Set();
      set.add(listener);
      listeners.set(localId, set);
      return () => {
        set.delete(listener);
        if (set.size === 0) listeners.delete(localId);
      };
    },
    [localId],
  );
  return useSyncExternalStore(
    subscribe,
    () => chatMediaEdits.get(localId),
    () => EMPTY,
  );
}
