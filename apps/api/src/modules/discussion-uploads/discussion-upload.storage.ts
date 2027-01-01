import { createReadStream } from "node:fs";
import { mkdir, stat, unlink } from "node:fs/promises";
import { extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import type { S3StorageService } from "@veolms/storage";
import { config } from "../../config.ts";

const UPLOAD_DIRECTORY = join(process.cwd(), ".data", "discussion-uploads");
const OBJECT_PREFIX = "protected/discussion-uploads";
export const DISCUSSION_UPLOAD_URL_PREFIX = "/v1/discussion-uploads";

export const DISCUSSION_ALLOWED_EXTENSIONS_BY_MIME: Readonly<
  Record<string, readonly string[]>
> = {
  "image/gif": [".gif"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "video/mp4": [".mp4"],
  "video/quicktime": [".mov"],
  "video/webm": [".webm"],
  "application/pdf": [".pdf"],
  "application/msword": [".doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [
    ".docx",
  ],
  "application/vnd.ms-excel": [".xls"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
    ".xlsx",
  ],
  "application/vnd.ms-powerpoint": [".ppt"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": [
    ".pptx",
  ],
  "text/plain": [".txt", ".text"],
  "text/markdown": [".md"],
  "text/csv": [".csv"],
  "application/json": [".json"],
};

export const DISCUSSION_DEFAULT_EXTENSION_FOR_MIME: Readonly<
  Record<string, string>
> = {
  "image/gif": ".gif",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "application/pdf": ".pdf",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    ".docx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    ".pptx",
  "text/plain": ".txt",
  "text/markdown": ".md",
  "text/csv": ".csv",
  "application/json": ".json",
};

const EXTENSION_MIME_TYPES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    Object.entries(DISCUSSION_DEFAULT_EXTENSION_FOR_MIME).map(
      ([mimeType, extension]) => [extension, mimeType],
    ),
  ),
  ".jpeg": "image/jpeg",
  ".text": "text/plain",
};

export function isSupportedDiscussionUploadMimeType(mimeType: string): boolean {
  return Object.prototype.hasOwnProperty.call(
    DISCUSSION_ALLOWED_EXTENSIONS_BY_MIME,
    mimeType,
  );
}

export function isAllowedExtensionForMimeType(
  extension: string,
  mimeType: string,
): boolean {
  const allowed = DISCUSSION_ALLOWED_EXTENSIONS_BY_MIME[mimeType];
  if (!allowed) return false;
  return allowed.includes(extension.toLowerCase());
}

export function getDiscussionAttachmentDisposition(
  mimeType: string,
  originalFileName?: string,
): string {
  const fileName = originalFileName || "attachment";
  // A header may carry ASCII only: a name with anything else (macOS puts a
  // narrow no-break space, U+202F, before "PM" in screenshot names) made
  // Node refuse the header and drop the connection, which Cloudflare showed
  // as a 520 (support ticket #1029). The quoted name is an ASCII fallback;
  // `filename*` carries the real one (RFC 6266), as in media.service.ts.
  const asciiName =
    fileName
      .replace(/[^\x20-\x7e]/g, "_")
      .replace(/["\\]/g, "_")
      .trim() || "attachment";
  const encodedName = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  const isInlineMedia = ["image/", "video/", "audio/"].some((type) =>
    mimeType.startsWith(type),
  );
  const dispositionType = isInlineMedia ? "inline" : "attachment";
  return `${dispositionType}; filename="${asciiName}"; filename*=UTF-8''${encodedName}`;
}

const SAFE_FILE_NAME = /^[0-9a-f-]{36}\.[A-Za-z0-9]{1,16}$/i;

export function isSafeDiscussionUploadFileName(fileName: string): boolean {
  return SAFE_FILE_NAME.test(fileName);
}

export function discussionUploadPublicUrl(fileName: string): string {
  return `${DISCUSSION_UPLOAD_URL_PREFIX}/${encodeURIComponent(fileName)}`;
}

export interface StoredDiscussionUpload {
  fileName: string;
  mimeType: string;
  size: number;
}

export interface DiscussionUploadFile {
  stream: Readable;
  mimeType: string;
  size: number;
}

export interface DiscussionUploadStore {
  /**
   * Stores a file under a caller-chosen name, streaming DIRECTLY to object
   * storage when it is configured (no disk spool, no in-memory buffering —
   * the buffered path cost up to 50MB of heap per concurrent upload). On
   * failure the partial object/file is cleaned up.
   */
  putNamedFromStream(input: {
    fileName: string;
    mimeType: string;
    stream: Readable;
  }): Promise<StoredDiscussionUpload>;
  /**
   * A file, or with `range` (bytes, both ends included) only that part of a
   * file on disk; `size` is always the whole file. Object storage ignores
   * `range`: callers there use a signed link, which the storage ranges itself.
   */
  get(
    fileName: string,
    range?: { start: number; end: number },
  ): Promise<DiscussionUploadFile | null>;
  remove(fileName: string): Promise<void>;
  /**
   * Removes a stored file and says so when it could not: `remove` is for
   * tidying up after a failed request and ignores errors, which a caller
   * that records the file as gone cannot afford. A file that is already
   * absent counts as removed.
   */
  removeOrThrow(fileName: string): Promise<void>;
}

export function discussionUploadStorageKey(fileName: string): string {
  return `${OBJECT_PREFIX}/${fileName}`;
}

function mimeFromFileName(
  fileName: string,
  fallback = "application/octet-stream",
): string {
  return EXTENSION_MIME_TYPES[extname(fileName).toLowerCase()] ?? fallback;
}

function shouldUseObjectStorage(): boolean {
  return Boolean(
    config.STORAGE_ACCESS_KEY_ID && config.STORAGE_SECRET_ACCESS_KEY,
  );
}

export interface UploadStoreLocation {
  /** Object storage folder, under `protected/` so files need a signed URL. */
  objectPrefix: string;
  /** Local folder used when object storage is not configured. */
  diskDirectory: string;
  /** Types this store takes besides the discussion ones. */
  alsoAccepts?: (mimeType: string) => boolean;
}

/**
 * The discussion store by default. Support keeps its files in a folder of
 * its own with the same rules (names, types, streaming, clean-up).
 */
export function createDiscussionUploadStore(
  objectStorage: S3StorageService,
  location: UploadStoreLocation = {
    objectPrefix: OBJECT_PREFIX,
    diskDirectory: UPLOAD_DIRECTORY,
  },
): DiscussionUploadStore {
  // Asked on each use: storage can be connected while the API runs. Each
  // operation asks once, so it never mixes bucket and disk.
  const currentS3 = () => (shouldUseObjectStorage() ? objectStorage : null);
  const storageKey = (fileName: string) =>
    `${location.objectPrefix}/${fileName}`;
  const diskPath = (fileName: string) => join(location.diskDirectory, fileName);

  async function writeDiskFile(
    fileName: string,
    mimeType: string,
    writer: (filePath: string) => Promise<void>,
  ): Promise<StoredDiscussionUpload> {
    await mkdir(location.diskDirectory, { recursive: true });
    const filePath = diskPath(fileName);
    try {
      await writer(filePath);
      const fileStats = await stat(filePath);
      return { fileName, mimeType, size: fileStats.size };
    } catch (error) {
      // "The name is taken" means the file at this path is another upload's
      // (the writer opens it with "wx" and never got to create one of its
      // own). Removing it here deleted the upload that won, and left that
      // upload's record pointing at nothing.
      if ((error as NodeJS.ErrnoException | null)?.code !== "EEXIST") {
        await unlink(filePath).catch(() => undefined);
      }
      throw error;
    }
  }

  return {
    async putNamedFromStream({ fileName, mimeType, stream }) {
      if (!isSafeDiscussionUploadFileName(fileName)) {
        throw new Error("UNSUPPORTED_DISCUSSION_UPLOAD_TYPE");
      }

      if (
        !isSupportedDiscussionUploadMimeType(mimeType) &&
        !location.alsoAccepts?.(mimeType)
      ) {
        throw new Error("UNSUPPORTED_DISCUSSION_UPLOAD_TYPE");
      }

      const s3 = currentS3();
      if (s3) {
        const key = storageKey(fileName);
        try {
          const { bytes } = await s3.putObjectStream(key, stream, mimeType);
          return { fileName, mimeType, size: bytes };
        } catch (error) {
          // A failed multipart upload is aborted by the SDK, but a stream
          // that errored right at the end may still have completed the
          // object — remove it so no orphan survives a failed request.
          await s3.deleteObject(key).catch(() => undefined);
          throw error;
        }
      }

      return writeDiskFile(fileName, mimeType, async (filePath) => {
        const { createWriteStream } = await import("node:fs");
        await pipeline(stream, createWriteStream(filePath, { flags: "wx" }));
      });
    },

    async get(fileName, range) {
      if (!isSafeDiscussionUploadFileName(fileName)) return null;

      const s3 = currentS3();
      if (s3) {
        const object = await s3.getObject(storageKey(fileName));
        if (object) {
          return {
            stream: object.body,
            mimeType: object.contentType ?? mimeFromFileName(fileName, ""),
            size: object.contentLength ?? 0,
          };
        }
      }

      const filePath = diskPath(fileName);
      try {
        const fileStats = await stat(filePath);
        if (!fileStats.isFile()) return null;
        return {
          stream: createReadStream(filePath, range),
          mimeType: mimeFromFileName(fileName, "application/octet-stream"),
          size: fileStats.size,
        };
      } catch {
        return null;
      }
    },

    async remove(fileName) {
      if (!isSafeDiscussionUploadFileName(fileName)) return;
      const s3 = currentS3();
      await unlink(diskPath(fileName)).catch(() => undefined);
      if (s3) {
        await s3.deleteObject(storageKey(fileName)).catch(() => undefined);
      }
    },

    async removeOrThrow(fileName) {
      if (!isSafeDiscussionUploadFileName(fileName)) {
        throw new Error("UNSUPPORTED_DISCUSSION_UPLOAD_TYPE");
      }
      const s3 = currentS3();
      await unlink(diskPath(fileName)).catch((error: unknown) => {
        const code = (error as { code?: unknown } | null)?.code;
        if (code !== "ENOENT") throw error;
      });
      if (s3) await s3.deleteObject(storageKey(fileName));
    },
  };
}
