import {
  SINGLE_PUT_MAX_BYTES,
  type PresignMediaRequest,
} from "@veolms/contracts";
import { getApiError } from "../../lib/api-error";
import {
  mediaService,
  type UploadProgress,
  type UploadProgressHandler,
} from "./media.service";

const CHECKPOINT_PREFIX = "veolms.video-upload.v1";
const PART_UPLOAD_CONCURRENCY = 4;
const PART_PRESIGN_BATCH_SIZE = 20;
/** Waits before the 1st, 2nd and 3rd retry of one part: three retries. */
const PART_RETRY_DELAYS_MS = [1_000, 3_000, 9_000];
/** A part that moves no bytes for this long is dropped and tried again. */
const PART_STALL_MS = 60_000;

export interface VideoUploadCheckpoint {
  mediaAssetId: string;
  fileSize: number;
  partSize: number;
  totalParts: number;
  visibility: PresignMediaRequest["visibility"];
  updatedAt: number;
}

export interface ResumableVideoUploadOptions {
  file: File;
  visibility?: PresignMediaRequest["visibility"];
  onProgress?: UploadProgressHandler;
  onResuming?: (progress: UploadProgress) => void;
  onCompleting?: () => void;
  signal?: AbortSignal;
  /** Whether an abort means "discard" rather than "pause and keep for later". */
  discardOnAbort?: () => boolean;
  /** Keeps this upload's checkpoint apart from the same file sent elsewhere. */
  scope?: string;
  /** The course whose lesson the video is for (its forensic watermark). */
  courseId?: string | null;
  /** A file of another type too large for one request; default video. */
  type?: PresignMediaRequest["type"];
  /** Overrides `file.type` (empty for some files). */
  contentType?: string;
}

export interface ResumableVideoUploadResult {
  mediaAssetId: string;
  resumed: boolean;
  uploadedBytes: number;
}

function checkpointKey(
  file: File,
  visibility: PresignMediaRequest["visibility"],
  scope?: string,
): string {
  // The scope (a lesson) keeps the same file sent to two lessons apart.
  return `${CHECKPOINT_PREFIX}:${scope ? `${scope}:` : ""}${visibility}:${file.name}:${file.size}:${file.lastModified}`;
}

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readVideoUploadCheckpoint(
  file: File,
  visibility: PresignMediaRequest["visibility"] = "protected",
  scope?: string,
): VideoUploadCheckpoint | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(checkpointKey(file, visibility, scope));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VideoUploadCheckpoint>;
    if (
      typeof parsed.mediaAssetId !== "string" ||
      parsed.fileSize !== file.size ||
      typeof parsed.partSize !== "number" ||
      typeof parsed.totalParts !== "number"
    ) {
      return null;
    }
    return {
      mediaAssetId: parsed.mediaAssetId,
      fileSize: parsed.fileSize,
      partSize: parsed.partSize,
      totalParts: parsed.totalParts,
      visibility,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

function writeVideoUploadCheckpoint(
  file: File,
  checkpoint: VideoUploadCheckpoint,
  scope?: string,
): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(
      checkpointKey(file, checkpoint.visibility, scope),
      JSON.stringify(checkpoint),
    );
  } catch {
    // Private browsing or a full quota must not break an upload.
  }
}

function clearVideoUploadCheckpoint(
  file: File,
  visibility: PresignMediaRequest["visibility"],
  scope?: string,
): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(checkpointKey(file, visibility, scope));
  } catch {
    // Ignore storage failures on cleanup.
  }
}

function createAbortError(): Error {
  const error = new Error("The video upload was cancelled.");
  error.name = "AbortError";
  return error;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function expectedPartSize(
  partNumber: number,
  partSize: number,
  fileSize: number,
): number {
  return Math.max(
    0,
    Math.min(partSize, fileSize - (partNumber - 1) * partSize),
  );
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (true) {
        const index = cursor++;
        if (index >= items.length) return;
        await worker(items[index]!);
      }
    },
  );
  await Promise.all(workers);
}

interface UploadedPart {
  partNumber: number;
  size: number;
}

function uploadPart(
  url: string,
  body: Blob,
  partNumber: number,
  signal: AbortSignal,
  onLoaded: (loaded: number) => void,
): Promise<UploadedPart> {
  return new Promise<UploadedPart>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      signal.removeEventListener("abort", abortUpload);
      clearTimeout(stallTimer);
    };
    // A dead connection can leave the request open for ever: the request has
    // no timeout of its own, and a dead one sends no progress events either.
    const armStall = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        finish(() =>
          reject(
            Object.assign(new Error("The media upload stalled."), {
              retryable: true,
            }),
          ),
        );
        xhr.abort();
      }, PART_STALL_MS);
    };
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const abortUpload = () => {
      xhr.abort();
      finish(() => reject(createAbortError()));
    };

    if (signal.aborted) {
      reject(createAbortError());
      return;
    }

    signal.addEventListener("abort", abortUpload, { once: true });
    xhr.open("PUT", url, true);
    xhr.withCredentials = false;
    xhr.upload.addEventListener("progress", (event) => {
      armStall();
      if (event.lengthComputable) onLoaded(event.loaded);
    });
    armStall();

    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        finish(() => resolve({ partNumber, size: body.size }));
        return;
      }
      finish(() =>
        reject(
          Object.assign(
            new Error(
              `Storage upload failed with status ${xhr.status || "unknown"}.`,
            ),
            { status: xhr.status, retryable: isRetryableStatus(xhr.status) },
          ),
        ),
      );
    });

    xhr.addEventListener("error", () =>
      finish(() =>
        reject(
          Object.assign(new Error("The media upload was interrupted."), {
            retryable: true,
          }),
        ),
      ),
    );
    xhr.addEventListener("timeout", () =>
      finish(() =>
        reject(
          Object.assign(new Error("The media upload timed out."), {
            retryable: true,
          }),
        ),
      ),
    );
    xhr.addEventListener("abort", () => {
      if (!settled) finish(() => reject(createAbortError()));
    });

    xhr.send(body);
  });
}

/** Storage answers worth another try: busy, expired link (re-signed), 5xx. */
function isRetryableStatus(status: number): boolean {
  return status === 403 || status === 408 || status === 429 || status >= 500;
}

function isRetryablePartError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error as { retryable?: boolean }).retryable === true
  );
}

/** Waits `ms`, then, while the device is offline, until it is back online. */
function waitBeforeRetry(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(createAbortError());
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      window.removeEventListener("online", onOnline);
    };
    const onAbort = () => {
      done();
      reject(createAbortError());
    };
    const onOnline = () => {
      done();
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => {
      if (navigator.onLine === false) {
        window.addEventListener("online", onOnline, { once: true });
        return;
      }
      done();
      resolve();
    }, ms);
  });
}

/**
 * One part, with up to three retries (1 s, 3 s and 9 s apart). A part that
 * storage refuses with 403 gets a fresh link first. Other parts keep going:
 * the upload as a whole fails only once a part has used its retries. A file
 * sent whole passes no `mediaAssetId`: its link cannot be signed again.
 */
async function uploadPartWithRetry(
  mediaAssetId: string | null,
  firstUrl: string,
  body: Blob,
  partNumber: number,
  signal: AbortSignal,
  onLoaded: (loaded: number) => void,
): Promise<UploadedPart> {
  let url = firstUrl;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await uploadPart(url, body, partNumber, signal, onLoaded);
    } catch (error) {
      if (
        isAbortError(error) ||
        attempt >= PART_RETRY_DELAYS_MS.length ||
        !isRetryablePartError(error)
      ) {
        throw error;
      }
      onLoaded(0);
      await waitBeforeRetry(PART_RETRY_DELAYS_MS[attempt]!, signal);
      if (mediaAssetId && (error as { status?: number }).status === 403) {
        const signed = await mediaService.presignMultipartUploadParts(
          mediaAssetId,
          [partNumber],
        );
        url =
          signed.parts.find((part) => part.partNumber === partNumber)?.url ??
          url;
      }
    }
  }
}

/**
 * Sends a video in one request and confirms it. One request cannot be
 * resumed, so a failed or stopped one leaves nothing behind. The checkpoint
 * is written only once the file is in storage: if confirming fails, the next
 * try confirms again instead of sending the file twice.
 */
async function uploadVideoWhole(
  options: ResumableVideoUploadOptions,
  visibility: PresignMediaRequest["visibility"],
  signal: AbortSignal,
): Promise<ResumableVideoUploadResult> {
  const { file } = options;
  const totalBytes = file.size;
  const { mediaAssetId, uploadUrl } = await mediaService.presignMediaUpload({
    filename: file.name,
    contentType: options.contentType ?? file.type,
    fileSize: totalBytes,
    type: options.type ?? "video",
    visibility,
    ...(options.courseId ? { courseId: options.courseId } : {}),
  });
  const report = (loaded: number) => {
    const loadedBytes = Math.min(loaded, totalBytes);
    options.onProgress?.({
      loadedBytes,
      totalBytes,
      percent: Math.round((loadedBytes / totalBytes) * 100),
    });
  };

  report(0);
  try {
    // The File itself, not a slice: the browser then sends its type, which
    // is signed into a public upload's link.
    await uploadPartWithRetry(null, uploadUrl, file, 1, signal, report);
  } catch (error) {
    void mediaService.abortMultipartUpload(mediaAssetId).catch(() => undefined);
    throw error;
  }
  report(totalBytes);

  writeVideoUploadCheckpoint(
    file,
    {
      mediaAssetId,
      fileSize: totalBytes,
      partSize: totalBytes,
      totalParts: 1,
      visibility,
      updatedAt: Date.now(),
    },
    options.scope,
  );
  options.onCompleting?.();
  await mediaService.confirmUpload(mediaAssetId);
  clearVideoUploadCheckpoint(file, visibility, options.scope);
  return { mediaAssetId, resumed: false, uploadedBytes: totalBytes };
}

/**
 * Uploads a video: in one request up to `SINGLE_PUT_MAX_BYTES`, in resumable
 * parts above it. For parts, a checkpoint in local storage ties the chosen
 * file to the API's media asset; when the same file is chosen again,
 * the parts storage already accepted are skipped and only the rest is sent.
 */
export async function uploadVideoResumable(
  options: ResumableVideoUploadOptions,
): Promise<ResumableVideoUploadResult> {
  const visibility = options.visibility ?? "protected";
  const { file, signal = new AbortController().signal } = options;
  const totalBytes = file.size;

  let mediaAssetId: string | null = null;
  let partSize = 0;
  let totalParts = 0;
  let completed = new Map<number, { partNumber: number; size: number }>();
  let resumed = false;

  const existing = readVideoUploadCheckpoint(file, visibility, options.scope);
  if (existing) {
    try {
      const status = await mediaService.getMultipartUploadStatus(
        existing.mediaAssetId,
      );
      mediaAssetId = existing.mediaAssetId;
      partSize = status.partSize;
      totalParts = status.totalParts;
      completed = new Map(
        status.uploadedParts
          .filter((part) => part.partNumber <= totalParts)
          .map((part) => [part.partNumber, part]),
      );
      resumed = completed.size > 0;
    } catch (error) {
      const apiError = getApiError(error);
      if (apiError.code === "UPLOAD_ALREADY_COMPLETED") {
        // The parts were joined but the checkpoint was not cleared (for
        // example the tab closed right after completion). Reuse that asset.
        clearVideoUploadCheckpoint(file, visibility, options.scope);
        options.onProgress?.({
          loadedBytes: totalBytes,
          totalBytes,
          percent: 100,
        });
        return {
          mediaAssetId: existing.mediaAssetId,
          resumed: true,
          uploadedBytes: totalBytes,
        };
      }
      if (apiError.code === "MULTIPART_UPLOAD_NOT_ACTIVE") {
        // The file is in storage (its parts joined, or sent whole), but
        // confirmation failed before the asset became usable. Try confirmation
        // again rather than sending a second copy and orphaning the first.
        try {
          await mediaService.confirmUpload(existing.mediaAssetId);
          clearVideoUploadCheckpoint(file, visibility, options.scope);
          options.onProgress?.({
            loadedBytes: totalBytes,
            totalBytes,
            percent: 100,
          });
          return {
            mediaAssetId: existing.mediaAssetId,
            resumed: true,
            uploadedBytes: totalBytes,
          };
        } catch (confirmationError) {
          const confirmationApiError = getApiError(confirmationError);
          const canDiscard =
            confirmationApiError.code === "FILE_NOT_FOUND" ||
            confirmationApiError.code === "FILE_SIZE_MISMATCH" ||
            confirmationApiError.code === "FILE_TYPE_MISMATCH" ||
            confirmationApiError.code === "MEDIA_NOT_FOUND";
          if (!canDiscard) throw confirmationError;
        }
      }
      if (apiError.status !== 404 && apiError.status !== 409) {
        // A transient failure must not throw away the checkpoint: retrying
        // should still resume the parts that are already in storage.
        throw error;
      }
      // The server-side session expired or no longer exists; start a new one.
      clearVideoUploadCheckpoint(file, visibility, options.scope);
      mediaAssetId = null;
    }
  }

  if (!mediaAssetId && totalBytes <= SINGLE_PUT_MAX_BYTES) {
    return await uploadVideoWhole(options, visibility, signal);
  }

  if (!mediaAssetId) {
    const started = await mediaService.startMultipartVideoUpload({
      filename: file.name,
      contentType: options.contentType ?? file.type,
      fileSize: file.size,
      type: options.type,
      visibility,
      ...(options.courseId ? { courseId: options.courseId } : {}),
    });
    mediaAssetId = started.mediaAssetId;
    partSize = started.partSize;
    totalParts = started.totalParts;
    completed = new Map();
    writeVideoUploadCheckpoint(
      file,
      {
        mediaAssetId,
        fileSize: file.size,
        partSize,
        totalParts,
        visibility,
        updatedAt: Date.now(),
      },
      options.scope,
    );
  }

  const loadedByPart = new Map<number, number>();
  let lastProgress: UploadProgress = {
    loadedBytes: 0,
    totalBytes,
    percent: 0,
  };

  const emitProgress = () => {
    let loadedBytes = 0;
    for (const part of completed.values()) {
      loadedBytes += expectedPartSize(part.partNumber, partSize, totalBytes);
    }
    for (const [partNumber, loaded] of loadedByPart) {
      if (completed.has(partNumber)) continue;
      loadedBytes += Math.min(
        loaded,
        expectedPartSize(partNumber, partSize, totalBytes),
      );
    }
    loadedBytes = Math.min(loadedBytes, totalBytes);
    lastProgress = {
      loadedBytes,
      totalBytes,
      percent: totalBytes
        ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100))
        : 0,
    };
    options.onProgress?.(lastProgress);
  };

  emitProgress();
  if (resumed) options.onResuming?.(lastProgress);

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (signal.aborted) controller.abort();
  else signal.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const missing: number[] = [];
    for (let partNumber = 1; partNumber <= totalParts; partNumber += 1) {
      if (!completed.has(partNumber)) missing.push(partNumber);
    }

    for (
      let offset = 0;
      offset < missing.length;
      offset += PART_PRESIGN_BATCH_SIZE
    ) {
      const batch = missing.slice(offset, offset + PART_PRESIGN_BATCH_SIZE);
      const signed = await mediaService.presignMultipartUploadParts(
        mediaAssetId,
        batch,
      );
      const urlByPart = new Map(
        signed.parts.map((part) => [part.partNumber, part.url]),
      );

      await runWithConcurrency(
        batch,
        PART_UPLOAD_CONCURRENCY,
        async (partNumber) => {
          const url = urlByPart.get(partNumber);
          if (!url) {
            throw new Error(
              `Storage did not return a URL for upload part ${partNumber}.`,
            );
          }
          const start = (partNumber - 1) * partSize;
          const end = Math.min(start + partSize, totalBytes);
          const blob = file.slice(start, end);
          const result = await uploadPartWithRetry(
            mediaAssetId,
            url,
            blob,
            partNumber,
            controller.signal,
            (loaded) => {
              loadedByPart.set(partNumber, loaded);
              emitProgress();
            },
          );
          loadedByPart.delete(partNumber);
          completed.set(partNumber, result);
          emitProgress();
        },
      );
    }

    options.onCompleting?.();
    const parts = [...completed.values()].sort(
      (left, right) => left.partNumber - right.partNumber,
    );
    if (parts.length !== totalParts) {
      throw new Error(
        "Some parts were not uploaded. The upload can be resumed.",
      );
    }

    await mediaService.completeMultipartUpload(mediaAssetId);
    clearVideoUploadCheckpoint(file, visibility, options.scope);

    options.onProgress?.({
      loadedBytes: totalBytes,
      totalBytes,
      percent: 100,
    });

    return { mediaAssetId, resumed, uploadedBytes: totalBytes };
  } catch (error) {
    controller.abort();
    if (isAbortError(error) && options.discardOnAbort?.() && mediaAssetId) {
      clearVideoUploadCheckpoint(file, visibility, options.scope);
      await mediaService
        .abortMultipartUpload(mediaAssetId)
        .catch(() => undefined);
    }
    throw error;
  } finally {
    signal.removeEventListener("abort", onExternalAbort);
  }
}

/**
 * Uploads a non-video file and confirms it: in one request, or in parts
 * when it is larger than one request may carry. Resolves with its media id.
 */
export async function uploadMediaFile(
  payload: PresignMediaRequest,
  file: File,
  onProgress?: UploadProgressHandler,
): Promise<string> {
  if (file.size > SINGLE_PUT_MAX_BYTES) {
    const result = await uploadVideoResumable({
      file,
      type: payload.type,
      contentType: payload.contentType,
      visibility: payload.visibility,
      // The same file sent as another type must not resume this asset.
      scope: payload.type,
      onProgress,
    });
    return result.mediaAssetId;
  }
  const presigned = await mediaService.presignMediaUpload(payload);
  await mediaService.uploadFileToPresignedUrl(
    presigned.uploadUrl,
    file,
    onProgress,
  );
  const confirmation = await mediaService.confirmUpload(presigned.mediaAssetId);
  if (confirmation.status !== "uploaded" && confirmation.status !== "ready") {
    throw new Error("The uploaded file could not be verified.");
  }
  return presigned.mediaAssetId;
}

/**
 * Forgets an upload that is not running any more: its checkpoint, and the
 * parts storage still holds for it.
 */
export async function discardVideoUpload(
  file: File,
  visibility: PresignMediaRequest["visibility"],
  scope?: string,
): Promise<void> {
  const checkpoint = readVideoUploadCheckpoint(file, visibility, scope);
  clearVideoUploadCheckpoint(file, visibility, scope);
  if (checkpoint) {
    await mediaService
      .abortMultipartUpload(checkpoint.mediaAssetId)
      .catch(() => undefined);
  }
}
