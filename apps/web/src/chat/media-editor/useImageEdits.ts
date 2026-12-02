import {
  canRedo,
  canUndo,
  commit,
  EMPTY_HISTORY,
  hasEdits,
  newHistory,
  NO_EDITS,
  NO_VIDEO_EDITS,
  redo,
  sealStep,
  undo,
  type EditHistory,
  type ImageEdits,
  type VideoEdits,
} from "@veolms/image-editor";
import { useEffect, useMemo } from "react";

import type { OutgoingFile } from "../../services/chat";
import {
  chatMediaEdits,
  useMediaEdits,
} from "../../store/chatMediaEdits.store";
import { renderSmall } from "./editedMedia";
import { loadPreview } from "./previewImage";

/** The edits of one picked photo, and what changes them. */
export function useImageEdits(localId: string) {
  const { image } = useMediaEdits(localId);
  const history = image ?? EMPTY_HISTORY;
  const actions = useMemo(() => {
    const change = (
      next: (history: EditHistory<ImageEdits>) => EditHistory<ImageEdits>,
    ) => {
      const now = chatMediaEdits.get(localId).image ?? EMPTY_HISTORY;
      const changed = next(now);
      if (changed !== now) chatMediaEdits.set(localId, { image: changed });
    };
    return {
      /** Adds a step; steps with the same key are one (a dragged slider). */
      commit: (
        next: ImageEdits | ((edits: ImageEdits) => ImageEdits),
        mergeKey: string | null = null,
      ) =>
        change((now) =>
          commit(
            now,
            typeof next === "function" ? next(now.present) : next,
            mergeKey,
          ),
        ),
      seal: () => change(sealStep),
      undo: () => change(undo),
      redo: () => change(redo),
      /** Takes the last step back as if it had never been. */
      drop: () => change((now) => ({ ...undo(now), future: now.future })),
    };
  }, [localId]);
  return {
    edits: history.present,
    canUndo: canUndo(history),
    canRedo: canRedo(history),
    ...actions,
  };
}

/** The trim and sound of one picked video. */
export function useVideoEdits(localId: string) {
  const { video } = useMediaEdits(localId);
  const history = video ?? EMPTY_VIDEO;
  const actions = useMemo(() => {
    const change = (
      next: (history: EditHistory<VideoEdits>) => EditHistory<VideoEdits>,
    ) => {
      const now = chatMediaEdits.get(localId).video ?? EMPTY_VIDEO;
      const changed = next(now);
      if (changed !== now) chatMediaEdits.set(localId, { video: changed });
    };
    return {
      commit: (
        next: (edits: VideoEdits) => VideoEdits,
        mergeKey: string | null = null,
      ) => change((now) => commit(now, next(now.present), mergeKey)),
      seal: () => change(sealStep),
      undo: () => change(undo),
      redo: () => change(redo),
    };
  }, [localId]);
  return {
    edits: history.present,
    canUndo: canUndo(history),
    canRedo: canRedo(history),
    ...actions,
  };
}

const EMPTY_VIDEO = newHistory(NO_VIDEO_EDITS);

/** The small picture of the result: the strip's, and the sent bubble's. */
const PREVIEW_EDGE = 1280;
const PREVIEW_DELAY_MS = 350;

const making = new Map<string, Promise<string | null>>();

/** Makes the small picture of the edits as they are now, if it is not made. */
export function makeEditedPreview(
  file: Pick<OutgoingFile, "localId" | "file" | "width" | "height">,
): Promise<string | null> {
  const state = chatMediaEdits.get(file.localId);
  const edits = state.image?.present ?? NO_EDITS;
  if (!hasEdits(edits) || !file.width || !file.height) {
    if (state.previewUrl) {
      URL.revokeObjectURL(state.previewUrl);
      chatMediaEdits.set(file.localId, { previewUrl: null, previewOf: null });
    }
    return Promise.resolve(null);
  }
  if (state.previewOf === edits) return Promise.resolve(state.previewUrl);
  const running = making.get(file.localId);
  if (running) return running.then(() => makeEditedPreview(file));
  const source = { width: file.width, height: file.height };
  const work = loadPreview(file.localId, file.file, source)
    .then((picture) => renderSmall(picture, source, edits, PREVIEW_EDGE))
    .then((blob) => {
      // Removed or sent meanwhile: nothing to keep it for.
      if (!chatMediaEdits.get(file.localId).image) return null;
      const old = chatMediaEdits.get(file.localId).previewUrl;
      const url = URL.createObjectURL(blob);
      chatMediaEdits.set(file.localId, { previewUrl: url, previewOf: edits });
      if (old) setTimeout(() => URL.revokeObjectURL(old), 1_000);
      return url;
    })
    .catch(() => null)
    .finally(() => making.delete(file.localId));
  making.set(file.localId, work);
  return work;
}

/** Keeps the small picture in step with the edits, a moment behind. */
export function useEditedPreview(file: OutgoingFile) {
  const { image, previewUrl, previewOf } = useMediaEdits(file.localId);
  const edits = image?.present ?? null;
  useEffect(() => {
    if (file.kind !== "image" || !edits || edits === previewOf) return;
    const timer = setTimeout(
      () => void makeEditedPreview(file),
      PREVIEW_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [file, edits, previewOf]);
  return hasEdits(edits) ? previewUrl : null;
}
