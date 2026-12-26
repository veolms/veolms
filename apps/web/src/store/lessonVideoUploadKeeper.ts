import { useSyncExternalStore } from "react";
import type { PresignMediaRequest } from "@veolms/contracts";
import { getApiError } from "../lib/api-error";
import {
  discardVideoUpload,
  mediaService,
  uploadVideoResumable,
} from "../services/media";
import {
  isNewBuildWaiting,
  setKeptVideoUploadActive,
  subscribeLessonVideoUploads,
} from "./lessonVideoUploads";

/**
 * The upload keeper: every lesson video upload of the course editor and the
 * Edit lesson page runs here, not inside the card or part that started it.
 * A card can close, scroll away or be left for another part of the editor
 * and the upload goes on; the card (or the tray) only shows its state.
 *
 * A lesson has at most one kept upload, found by the lesson's id:
 *  - uploading / confirming: the file is being sent. Parts retry, and a
 *    dropped transfer resumes from the checkpoint a few times by itself.
 *  - processing: sent; the video waits to be attached to its lesson. A card
 *    that is on screen claims it (it follows the transcoding and attaches).
 *    With no card on screen the keeper attaches it itself.
 *  - attaching: the keeper is attaching it.
 *  - failed: the transfer gave up. Retry resumes a file sent in parts where
 *    it stopped, and sends a smaller one again.
 *  - attach-failed: sent, but the lesson would not take it. Retry attaches.
 */
export type KeptUploadStatus =
  | "uploading"
  | "confirming"
  | "processing"
  | "attaching"
  | "failed"
  | "attach-failed";

export interface KeptUpload {
  key: string;
  /** The lesson's title, for the tray. */
  label: string;
  file: File;
  visibility: PresignMediaRequest["visibility"];
  /** The lesson's course: its forensic watermark decides how the video is encoded. */
  courseId: string | null;
  status: KeptUploadStatus;
  percent: number;
  loadedBytes: number;
  error: string | null;
  /** Shown while the keeper retries by itself: "Connection lost. Trying again…" */
  note: string | null;
  mediaAssetId: string | null;
  /** The lesson's video when the upload started: this one replaces it. */
  replacesMediaId: string | null;
  /** Attach as soon as the file is sent (a first video, or a failed one). */
  attachNow: boolean;
  /** A card on screen is attaching it. */
  claimed: boolean;
}

type Attach = (
  mediaAssetId: string,
) => void | boolean | Promise<void | boolean>;

/**
 * Transfers stopped for good (their storage parts are dropped). Kept per
 * transfer, not per lesson, so a new file chosen right after a cancel does
 * not undo the cancel.
 */
const discarded = new WeakSet<AbortController>();

interface Runtime {
  attach: Attach;
  controller: AbortController | null;
  /** Cards on screen for this lesson. */
  mounts: number;
  /** The keeper is attaching (or waiting to attach) this lesson's video. */
  attaching: boolean;
}

const AUTO_RESUME_DELAYS_MS = [2_000, 5_000, 10_000];
/** Failed status checks in a row (about a minute) before giving up. */
const MAX_STATUS_MISSES = 15;
const POLL_MS = 4_000;
const ATTACH_FAILED = "The video could not be attached to this lesson.";

let entries = new Map<string, KeptUpload>();
const runtimes = new Map<string, Runtime>();
const listeners = new Set<() => void>();
let snapshot: readonly KeptUpload[] = [];

function emit() {
  snapshot = [...entries.values()];
  for (const listener of listeners) listener();
}

/** Whether an upload in this state is still going (a failed one is not). */
function isWorking(status: KeptUpload["status"]) {
  return status !== "failed" && status !== "attach-failed";
}

function patch(key: string, changes: Partial<KeptUpload>) {
  const current = entries.get(key);
  if (!current) return;
  entries = new Map(entries).set(key, { ...current, ...changes });
  setKeptVideoUploadActive(key, isWorking(entries.get(key)!.status));
  emit();
}

function remove(key: string) {
  if (!entries.has(key)) return;
  entries = new Map(entries);
  entries.delete(key);
  setKeptVideoUploadActive(key, false);
  emit();
}

function runtimeFor(key: string, attach?: Attach): Runtime {
  let runtime = runtimes.get(key);
  if (!runtime) {
    runtime = {
      attach: attach ?? (() => false),
      controller: null,
      mounts: 0,
      attaching: false,
    };
    runtimes.set(key, runtime);
  } else if (attach) {
    runtime.attach = attach;
  }
  return runtime;
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/** A refusal that trying again cannot cure (wrong file, no right to upload). */
function isFinalFailure(error: unknown): boolean {
  if ((error as { retryable?: boolean } | null)?.retryable === false) {
    return true;
  }
  const { status } = getApiError(error);
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function plainError(error: unknown): string {
  if (isFinalFailure(error)) {
    return error instanceof Error ? error.message : getApiError(error).message;
  }
  return "The upload stopped after several tries. Press Retry to try again.";
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function abortError() {
  return Object.assign(new Error("The video upload was cancelled."), {
    name: "AbortError",
  });
}

/**
 * What the bar shows: never less than it already showed. A part that starts
 * over after a refusal, or a resume that counts only the parts storage holds,
 * must not pull the number back down; it waits until the sending catches up.
 */
function forward(key: string, percent: number, loadedBytes: number) {
  const shown = entries.get(key);
  return {
    percent: Math.max(shown?.percent ?? 0, percent),
    loadedBytes: Math.max(shown?.loadedBytes ?? 0, loadedBytes),
  };
}

/** Sends the file; resumes from the checkpoint by itself after a drop. */
async function runTransfer(key: string, controller: AbortController) {
  const runtime = runtimeFor(key);
  const entry = entries.get(key);
  if (!entry) return;
  for (let resumes = 0; ; resumes += 1) {
    try {
      const result = await uploadVideoResumable({
        file: entry.file,
        visibility: entry.visibility,
        courseId: entry.courseId,
        scope: key,
        signal: controller.signal,
        discardOnAbort: () => discarded.has(controller),
        onResuming: ({ loadedBytes, percent }) =>
          patch(key, forward(key, percent, loadedBytes)),
        onProgress: ({ loadedBytes, percent }) =>
          patch(key, { ...forward(key, percent, loadedBytes), note: null }),
        onCompleting: () => patch(key, { status: "confirming" }),
      });
      // Cancelled (or replaced by another file) while the last step ran:
      // this result is not wanted.
      if (controller.signal.aborted || runtime.controller !== controller) {
        return;
      }
      runtime.controller = null;
      patch(key, {
        status: "processing",
        mediaAssetId: result.mediaAssetId,
        percent: 100,
        loadedBytes: entry.file.size,
        note: null,
        claimed: false,
      });
      if (runtime.mounts === 0) void attachWithoutCard(key);
      return;
    } catch (error) {
      if (isAbort(error) || controller.signal.aborted) return;
      const delay = AUTO_RESUME_DELAYS_MS[resumes];
      if (delay === undefined || isFinalFailure(error)) {
        runtime.controller = null;
        patch(key, {
          status: "failed",
          error: plainError(error),
          note: null,
        });
        return;
      }
      patch(key, {
        status: "uploading",
        note: "The connection dropped. Trying again…",
      });
      try {
        await wait(delay, controller.signal);
      } catch {
        // Cancelled between two tries: storage still holds the parts.
        if (discarded.has(controller)) {
          void discardVideoUpload(entry.file, entry.visibility, key);
        }
        return;
      }
    }
  }
}

/**
 * Nobody is looking at the lesson: attach the sent video ourselves. A
 * replacement for a video that plays waits until the new one plays too.
 */
async function attachWithoutCard(key: string) {
  const runtime = runtimeFor(key);
  if (runtime.attaching) return;
  runtime.attaching = true;
  const startedWith = entries.get(key)?.mediaAssetId;
  try {
    await attachUnwatched(key, runtime);
  } finally {
    runtime.attaching = false;
  }
  // Another video was sent for this lesson while this one was waited for:
  // its own attach was skipped because this one was running.
  const now = entries.get(key);
  if (
    now?.status === "processing" &&
    now.mediaAssetId !== startedWith &&
    runtime.mounts === 0
  ) {
    void attachWithoutCard(key);
  }
}

async function attachUnwatched(key: string, runtime: Runtime) {
  const unwatched = () => {
    const entry = entries.get(key);
    return Boolean(entry) && !entry!.claimed && runtime.mounts === 0;
  };
  let entry = entries.get(key);
  if (!entry?.mediaAssetId || !unwatched()) return;
  const polledId = entry.mediaAssetId;
  // Still the upload this run started with (another may have replaced it).
  const same = () => entries.get(key)?.mediaAssetId === polledId;

  if (!entry.attachNow) {
    let misses = 0;
    for (;;) {
      try {
        const progress = await mediaService.getVideoJobProgress(
          entry.mediaAssetId,
        );
        misses = 0;
        // A video that plays is ready, even if a higher quality failed.
        if (
          progress.playbackReady ||
          progress.status === "ready" ||
          progress.status === "completed"
        ) {
          break;
        }
        if (progress.status === "failed" || progress.status === "cancelled") {
          if (unwatched() && same()) {
            patch(key, {
              status: "failed",
              error: "The new video could not be processed.",
            });
          }
          return;
        }
      } catch {
        // A hiccup in the status call: ask again, but not for ever (the
        // video may be gone, or we may no longer be allowed to see it).
        misses += 1;
        if (misses >= MAX_STATUS_MISSES) {
          if (unwatched() && same()) {
            patch(key, {
              status: "failed",
              error: "The new video could not be checked.",
            });
          }
          return;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      if (!unwatched() || !same()) return;
    }
  }

  entry = entries.get(key);
  if (!entry?.mediaAssetId || !unwatched() || !same()) return;
  patch(key, { status: "attaching", error: null });
  try {
    const sentId = entry.mediaAssetId;
    const attached = await runtime.attach(sentId);
    if (attached === false) throw new Error(ATTACH_FAILED);
    finishKeptUpload(key, sentId);
  } catch (error) {
    // Another upload may have replaced this entry meanwhile: leave it be.
    if (entries.get(key)?.mediaAssetId !== entry.mediaAssetId) return;
    patch(key, {
      status: "attach-failed",
      error: error instanceof Error ? error.message : ATTACH_FAILED,
    });
  }
}

export function startKeptUpload(options: {
  key: string;
  label: string;
  file: File;
  visibility?: PresignMediaRequest["visibility"];
  courseId?: string | null;
  replacesMediaId: string | null;
  attachNow: boolean;
  attach: Attach;
}) {
  const existing = entries.get(options.key);
  if (existing?.status === "uploading" || existing?.status === "confirming") {
    return;
  }
  const runtime = runtimeFor(options.key, options.attach);
  runtime.controller?.abort();
  const controller = new AbortController();
  runtime.controller = controller;
  entries = new Map(entries).set(options.key, {
    key: options.key,
    label: options.label,
    file: options.file,
    visibility: options.visibility ?? "protected",
    courseId: options.courseId ?? null,
    status: "uploading",
    percent: 0,
    loadedBytes: 0,
    error: null,
    note: null,
    mediaAssetId: null,
    replacesMediaId: options.replacesMediaId,
    attachNow: options.attachNow,
    claimed: false,
  });
  setKeptVideoUploadActive(options.key, true);
  emit();
  void runTransfer(options.key, controller);
}

/** Retry: a failed transfer resumes; a refused attach is attached again. */
export function retryKeptUpload(key: string) {
  const entry = entries.get(key);
  if (!entry) return;
  const runtime = runtimeFor(key);
  if (entry.status === "failed" && !entry.mediaAssetId) {
    runtime.controller?.abort();
    const controller = new AbortController();
    runtime.controller = controller;
    patch(key, { status: "uploading", error: null, note: null });
    void runTransfer(key, controller);
  } else if (entry.status === "attach-failed" && runtime.mounts === 0) {
    patch(key, { status: "processing", error: null });
    void attachWithoutCard(key);
  } else if (entry.status === "attach-failed") {
    patch(key, { status: "processing", error: null, claimed: false });
  }
}

/** Stops for good: the file is dropped and storage forgets the parts. */
export function cancelKeptUpload(key: string) {
  const entry = entries.get(key);
  // The last step (joining the parts) cannot be taken back: it finishes.
  if (entry?.status === "confirming") return;
  if (entry?.status === "failed" && !entry.mediaAssetId) {
    // Nothing is sending: storage still holds the parts of the failed try.
    void discardVideoUpload(entry.file, entry.visibility, key);
  }
  const runtime = runtimes.get(key);
  if (runtime) {
    if (runtime.controller) discarded.add(runtime.controller);
    runtime.controller?.abort();
    runtime.controller = null;
  }
  remove(key);
}

/** The author leaves the editor: stop sending, keep the checkpoint. */
export function pauseKeptUploads() {
  for (const [key, entry] of entries) {
    // A failed try belongs to the editor that is closing (its checkpoint is
    // kept, so choosing the file again resumes): another editor must not show
    // it. A sent video that could not be attached stays, for its Retry.
    if (entry.status === "failed") {
      remove(key);
      continue;
    }
    // Confirming is the last, short step: it finishes and the keeper attaches.
    if (entry.status !== "uploading") continue;
    const runtime = runtimes.get(key);
    if (runtime) {
      runtime.controller?.abort();
      runtime.controller = null;
    }
    remove(key);
  }
}

export function hasKeptUpload(key: string): boolean {
  return entries.has(key);
}

/** A card on screen takes over a sent video. False: not the card's to take. */
export function claimKeptUpload(key: string): boolean {
  const entry = entries.get(key);
  if (
    !entry?.mediaAssetId ||
    entry.claimed ||
    (entry.status !== "processing" &&
      entry.status !== "attach-failed" &&
      entry.status !== "failed")
  ) {
    return false;
  }
  patch(key, { claimed: true, status: "processing", error: null });
  return true;
}

/**
 * The video `mediaId` was attached: nothing is left to keep for it. A newer
 * upload of the same lesson is not touched.
 */
export function finishKeptUpload(key: string, mediaId: string) {
  if (entries.get(key)?.mediaAssetId === mediaId) remove(key);
}

/** A sent video could not be processed (the card on screen saw it). */
export function failKeptUpload(key: string, mediaId: string, error: string) {
  const entry = entries.get(key);
  if (entry?.mediaAssetId !== mediaId) return;
  if (entry.status !== "processing" && entry.status !== "attaching") return;
  // Not claimed any more: Retry Transcoding claims it again.
  patch(key, { status: "failed", error, claimed: false });
}

/** The card's way to attach, current as long as it is on screen. */
export function setKeptUploadAttach(key: string, attach: Attach) {
  const runtime = runtimes.get(key);
  if (runtime) runtime.attach = attach;
}

/**
 * A card for this lesson is on screen. When the last one goes, a video the
 * card was still attaching falls back to the keeper.
 */
export function watchKeptUpload(key: string, attach: Attach): () => void {
  const runtime = runtimeFor(key, attach);
  runtime.mounts += 1;
  return () => {
    runtime.mounts -= 1;
    if (runtime.mounts > 0) return;
    const entry = entries.get(key);
    if (entry?.mediaAssetId && entry.status === "processing") {
      patch(key, { claimed: false });
      void attachWithoutCard(key);
    } else if (!entry) {
      runtimes.delete(key);
    }
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useKeptUpload(key: string | null): KeptUpload | null {
  return useSyncExternalStore(
    subscribe,
    () => (key ? (entries.get(key) ?? null) : null),
    () => null,
  );
}

/** Whether a video is still being sent, or waits to be added to its lesson. */
export function useUploadsRunning(): boolean {
  return useKeptUploads().some((upload) => isWorking(upload.status));
}

/**
 * A video is still being sent: leaving the editor stops it. (A video that
 * is sent and waits to be attached goes on by itself, so it is not asked.)
 */
export function useUploadsSending(): boolean {
  return useKeptUploads().some(
    (upload) => upload.status === "uploading" || upload.status === "confirming",
  );
}

export function useKeptUploads(): readonly KeptUpload[] {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  );
}

export function useNewBuildWaiting(): boolean {
  return useSyncExternalStore(
    subscribeLessonVideoUploads,
    isNewBuildWaiting,
    () => false,
  );
}
