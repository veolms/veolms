import { join } from "node:path";
import type { Readable } from "node:stream";

import {
  CHAT_PREVIEW_MAX_BYTES,
  CHAT_PREVIEW_MIME_TYPES,
  CHAT_RESTORE_DAYS,
  CHAT_UPLOAD_DAILY_BYTES,
  CHAT_UPLOAD_MULTIPART_FROM_BYTES,
  chatUploadMaxBytes,
  CHAT_UPLOAD_MIME_TYPES,
  type ChatAttachment,
  type ChatUploadKind,
} from "@veolms/contracts";
import {
  isAssistantUserId,
  type ChatUploadPreviewState,
} from "@veolms/database";
import type { S3StorageService } from "@veolms/storage";

import { createDiscussionUploadStore } from "../../discussion-uploads/discussion-upload.storage.ts";
import { createStorageGuard } from "../../storage/index.ts";
import type { MessagesService } from "../messages/messages.service.ts";
import { ROLE_LEVEL } from "../shared/chat.access.ts";
import { hasObjectStorage, thumbnailKey } from "../shared/chat.direct-links.ts";
import { ChatErrors } from "../shared/chat.errors.ts";
import {
  chatUploadPreviewUrl,
  chatUploadUrl,
} from "../shared/chat.presenters.ts";
import { canHaveChatPreview, chatPreviewKey } from "../shared/chat.previews.ts";
import { createRoomViews } from "../shared/chat.room-views.ts";
import type { ChatRuntime } from "../shared/chat.runtime.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const PUT_EXPIRES_SECONDS = 15 * 60;
/** A file sent in parts may take hours on a slow line. */
const PART_EXPIRES_SECONDS = 12 * 60 * 60;
const MIB = 1024 * 1024;
/** Storage takes at most 10,000 parts per file, each at least 5 MiB. */
const MAX_PARTS = 10_000;
const MIN_PART_BYTES = 64 * MIB;

/**
 * Whether a voice file starts the way its kind of file must (WebM's EBML
 * header, MP4's `ftyp` box, Ogg's `OggS`). A browser tab still running
 * the app from before the 3 Dec 2026 fix sends recordings whose pieces are
 * out of order, which nobody can play; they are refused here, so they never
 * show up in a chat as if they were fine (procodrr.com, 3 Dec 2026).
 */
export function looksLikeAudio(head: Uint8Array, mimeType: string): boolean {
  const at = (offset: number, bytes: number[]) =>
    bytes.every((byte, index) => head[offset + index] === byte);
  if (mimeType === "audio/webm") return at(0, [0x1a, 0x45, 0xdf, 0xa3]);
  if (mimeType === "audio/mp4") return at(4, [0x66, 0x74, 0x79, 0x70]);
  if (mimeType === "audio/ogg") return at(0, [0x4f, 0x67, 0x67, 0x53]);
  return true;
}

/** Whole MiB, at least 64 MiB, and few enough parts for storage. */
export function multipartPartSize(fileSize: number): number {
  const forPartLimit = Math.ceil(Math.ceil(fileSize / MAX_PARTS) / MIB) * MIB;
  return Math.max(MIN_PART_BYTES, forPartLimit);
}
/** Read links expire on 6-hour boundaries so the same URL repeats (cacheable). */
const READ_BUCKET_SECONDS = 6 * 60 * 60;

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "audio/webm": ".weba",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/mpeg": ".mp3",
  "audio/aac": ".aac",
  "application/pdf": ".pdf",
  "application/zip": ".zip",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    ".docx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    ".pptx",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "text/markdown": ".md",
  "application/json": ".json",
};

const DAY_SECONDS = 24 * 60 * 60;

/** Documents the chat previews in the page (never HTML or scripts). */
const PREVIEWABLE_DOCUMENTS = new Set([
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);

/** Strips codec parameters ("audio/webm;codecs=opus" → "audio/webm"). */
function baseMime(mimeType: string): string {
  return mimeType.split(";")[0]!.trim().toLowerCase();
}

/**
 * Photos, videos, voice messages and documents (CHAT_ROOM_PLAN.md §14.6).
 * The browser uploads straight to object storage with a presigned PUT
 * (type and size bound into the signature); the API never handles the
 * bytes in production. Without object storage (local development) the file
 * is streamed to the API's disk instead.
 *
 * Reading checks chat access, then redirects to a signed URL whose expiry
 * is rounded to 6-hour buckets so browsers can cache it.
 */
export function createUploadsService(
  runtime: ChatRuntime,
  messages: MessagesService,
  storage: S3StorageService,
) {
  const { database, repository } = runtime;
  const views = createRoomViews(runtime);
  const space = createStorageGuard();
  const diskStore = createDiscussionUploadStore(storage, {
    objectPrefix: "protected/chat",
    diskDirectory: join(process.cwd(), ".data", "chat-uploads"),
  });

  /** A voice file's first bytes, read from storage, are those of its kind. */
  async function startsAsItsKind(upload: {
    kind: string;
    mime_type: string;
    storage_key: string;
  }): Promise<boolean> {
    if (upload.kind !== "audio") return true;
    const object = await storage.getObject(upload.storage_key, {
      range: "bytes=0-11",
    });
    if (!object) return true; // the size check above already found it
    const head: Buffer[] = [];
    let length = 0;
    for await (const chunk of object.body) {
      head.push(Buffer.from(chunk as Buffer));
      length += (chunk as Buffer).length;
      if (length >= 12) break;
    }
    object.body.destroy();
    return looksLikeAudio(
      Buffer.concat(head).subarray(0, 12),
      upload.mime_type,
    );
  }

  /**
   * Joins a file sent in parts. Storage's own list of the parts it holds is
   * used (the browser cannot read their ETags across origins). A retry after
   * the parts were already joined finds no upload to join: the size check
   * that follows decides then.
   */
  async function joinParts(storageKey: string, storageUploadId: string) {
    let parts: Array<{ partNumber: number; etag: string; size: number }>;
    try {
      parts = await storage.listMultipartUploadParts(
        storageKey,
        storageUploadId,
      );
    } catch {
      return;
    }
    if (parts.length === 0) throw ChatErrors.uploadMismatch();
    try {
      await storage.completeMultipartUpload(storageKey, storageUploadId, parts);
    } catch {
      throw ChatErrors.uploadMismatch();
    }
  }

  /** A short-lived link, on 6-hour boundaries so browsers can cache it. */
  async function signedRedirect(key: string, disposition?: string) {
    const now = Math.floor(Date.now() / 1000);
    const bucketEnd =
      Math.ceil((now + 60) / READ_BUCKET_SECONDS) * READ_BUCKET_SECONDS +
      READ_BUCKET_SECONDS;
    const expiresIn = bucketEnd - now;
    const url = await storage.getPresignedGetUrl(
      key,
      expiresIn,
      disposition ? { responseContentDisposition: disposition } : undefined,
    );
    return {
      kind: "redirect" as const,
      url,
      maxAge: Math.max(60, expiresIn - READ_BUCKET_SECONDS),
    };
  }

  /**
   * The file's name on disk (development, no object storage): the stored
   * object's, so a forwarded copy (its own row, same object) finds it.
   */
  function diskName(upload: {
    id: string;
    mime_type: string;
    storage_key?: string;
  }) {
    return (
      upload.storage_key?.split("/").pop() ??
      `${upload.id}${EXTENSIONS[upload.mime_type] ?? ".bin"}`
    );
  }

  function present(upload: {
    id: string;
    kind: ChatUploadKind;
    file_name: string;
    mime_type: string;
    size_bytes: string | number;
    width: number | null;
    height: number | null;
    duration_ms: number | null;
    waveform: number[] | null;
    preview_state: ChatUploadPreviewState;
  }): ChatAttachment {
    return {
      id: upload.id,
      kind: upload.kind,
      name: upload.file_name,
      mimeType: upload.mime_type,
      size: Number(upload.size_bytes),
      width: upload.width,
      height: upload.height,
      durationMs: upload.duration_ms,
      waveform: upload.waveform,
      url: chatUploadUrl(upload.id),
      // A preview that could not be stored still names its URL: the chat
      // then shows the kind's icon rather than the whole file. Files from
      // before previews (`none`) keep showing the file.
      ...(upload.preview_state !== "none"
        ? { previewUrl: chatUploadPreviewUrl(upload.id) }
        : {}),
    };
  }

  return {
    /**
     * `roles`: the uploader's account roles, for their storage space (a
     * learner's files must fit in it; staff are not limited).
     */
    async create(
      userId: string,
      roomId: string,
      input: {
        kind: ChatUploadKind;
        name: string;
        mimeType: string;
        size: number;
        width?: number | undefined;
        height?: number | undefined;
        durationMs?: number | undefined;
        waveform?: number[] | undefined;
        preview?: { mimeType: string; size: number } | undefined;
        previewUnavailable?: boolean | undefined;
      },
      roles: readonly string[] = [],
    ) {
      const ctx = await messages.assertCanPostIn(userId, roomId);
      if (!ctx.room.attachments_allowed && !ctx.canModerate) {
        throw ChatErrors.attachmentsOff();
      }
      const mimeType = baseMime(input.mimeType);
      const allowed = CHAT_UPLOAD_MIME_TYPES[input.kind] as readonly string[];
      if (!allowed.includes(mimeType)) throw ChatErrors.uploadType();

      // The bubble picture, made by the sending browser (images, videos,
      // PDFs). "Unavailable" records that it could not be made, so the
      // chat shows the kind's icon instead of the whole file.
      const wantsPreview = canHaveChatPreview(input.kind, mimeType);
      if ((input.preview || input.previewUnavailable) && !wantsPreview) {
        throw ChatErrors.uploadType();
      }
      if (input.preview && input.previewUnavailable) {
        throw ChatErrors.uploadType();
      }
      const previewMime = input.preview
        ? baseMime(input.preview.mimeType)
        : null;
      if (
        input.preview &&
        (!(CHAT_PREVIEW_MIME_TYPES as readonly string[]).includes(
          previewMime!,
        ) ||
          input.preview.size > CHAT_PREVIEW_MAX_BYTES)
      ) {
        throw ChatErrors.uploadType();
      }
      const previewBytes = input.preview?.size ?? 0;
      // Learners up to 200 MB a file; staff as much as storage takes.
      // An assistant's files (screenshots, reports) count like staff files.
      const isStaff =
        ROLE_LEVEL[ctx.role] >= ROLE_LEVEL.staff || isAssistantUserId(userId);
      const max = chatUploadMaxBytes(isStaff);
      if (input.size > max) throw ChatErrors.uploadTooBig(max);

      if (!isStaff) {
        const used = await repository.uploadedBytesSince(
          database,
          userId,
          new Date(Date.now() - DAY_MS),
        );
        if (used + input.size + previewBytes > CHAT_UPLOAD_DAILY_BYTES) {
          throw ChatErrors.uploadQuota();
        }
      }

      const id = crypto.randomUUID();
      const month = new Date().toISOString().slice(0, 7);
      // A month prefix lets a storage lifecycle rule expire old chat files.
      const storageKey = `protected/chat/${month}/${roomId}/${id}${EXTENSIONS[mimeType] ?? ".bin"}`;
      const previewKey = input.preview
        ? chatPreviewKey(storageKey, previewMime!)
        : null;
      const previewState: ChatUploadPreviewState = input.preview
        ? "pending"
        : input.previewUnavailable
          ? "failed"
          : "none";
      const name = input.name.replace(/[\\/\r\n"]/g, "_").slice(0, 200);
      // The file must fit in the uploader's space, checked and recorded in
      // one transaction (two uploads at once take turns).
      await database.transaction().execute(async (trx) => {
        await space.assertCanStore(trx, {
          userId,
          roles,
          bytes: input.size + previewBytes,
        });
        await repository.insertUpload(trx, {
          id,
          owner_id: userId,
          room_id: roomId,
          kind: input.kind,
          mime_type: mimeType,
          file_name: name,
          size_bytes: input.size,
          width: input.width ?? null,
          height: input.height ?? null,
          duration_ms: input.durationMs ?? null,
          waveform: input.waveform ?? null,
          storage_key: storageKey,
          preview_storage_key: previewKey,
          preview_size_bytes: input.preview?.size ?? null,
          preview_mime_type: input.preview ? previewMime : null,
          preview_state: previewState,
        });
      });

      // Where to PUT the bubble picture: the API in development, a signed
      // storage URL otherwise. None when the app could not make one.
      let previewTarget:
        | {
            uploadUrl: string;
            headers: Record<string, string>;
            viaApi: boolean;
          }
        | undefined;
      if (input.preview) {
        previewTarget = hasObjectStorage()
          ? {
              uploadUrl: await storage.getPresignedPutUrl(
                previewKey!,
                previewMime!,
                input.preview.size,
                PUT_EXPIRES_SECONDS,
                { bindContentType: true },
              ),
              headers: { "Content-Type": previewMime! },
              viaApi: false,
            }
          : {
              uploadUrl: `/v1/chat/uploads/${id}/preview`,
              headers: { "Content-Type": previewMime! },
              viaApi: true,
            };
      }

      if (!hasObjectStorage()) {
        return {
          uploadId: id,
          uploadUrl: `/v1/chat/uploads/${id}/content`,
          headers: { "Content-Type": mimeType },
          viaApi: true,
          ...(previewTarget ? { preview: previewTarget } : {}),
        };
      }
      // A large file (staff only: learners stop at 200 MB) goes up in
      // parts: one request may carry at most 5 GB.
      if (input.size > CHAT_UPLOAD_MULTIPART_FROM_BYTES) {
        const storageUploadId = await storage.createMultipartUpload(
          storageKey,
          mimeType,
        );
        const partSize = multipartPartSize(input.size);
        const partCount = Math.ceil(input.size / partSize);
        const partUrls = await Promise.all(
          Array.from({ length: partCount }, (_, index) =>
            storage.getPresignedUploadPartUrl(
              storageKey,
              storageUploadId,
              index + 1,
              PART_EXPIRES_SECONDS,
            ),
          ),
        );
        return {
          uploadId: id,
          uploadUrl: "",
          headers: {} as Record<string, string>,
          viaApi: false,
          multipart: { storageUploadId, partSize, partUrls },
          ...(previewTarget ? { preview: previewTarget } : {}),
        };
      }
      const uploadUrl = await storage.getPresignedPutUrl(
        storageKey,
        mimeType,
        input.size,
        PUT_EXPIRES_SECONDS,
        { bindContentType: true },
      );
      return {
        uploadId: id,
        uploadUrl,
        headers: { "Content-Type": mimeType },
        viaApi: false,
        ...(previewTarget ? { preview: previewTarget } : {}),
      };
    },

    /** Development only: the bytes come to the API when there is no object storage. */
    async putContent(userId: string, uploadId: string, stream: Readable) {
      if (hasObjectStorage()) throw ChatErrors.uploadNotFound();
      const upload = await repository.findUpload(database, uploadId);
      if (
        !upload ||
        upload.owner_id !== userId ||
        upload.status !== "pending"
      ) {
        throw ChatErrors.uploadNotFound();
      }
      const stored = await diskStore.putNamedFromStream({
        fileName: diskName(upload),
        mimeType: upload.mime_type,
        stream,
      });
      if (stored.size !== Number(upload.size_bytes)) {
        await diskStore.remove(diskName(upload));
        throw ChatErrors.uploadMismatch();
      }
      return { ok: true as const };
    },

    /** Development only: the bubble picture's bytes, after the file's. */
    async putPreview(userId: string, uploadId: string, stream: Readable) {
      if (hasObjectStorage()) throw ChatErrors.uploadNotFound();
      const upload = await repository.findUpload(database, uploadId);
      if (
        !upload ||
        upload.owner_id !== userId ||
        upload.status !== "pending" ||
        upload.preview_state !== "pending" ||
        !upload.preview_storage_key ||
        !upload.preview_mime_type ||
        upload.preview_size_bytes === null
      ) {
        throw ChatErrors.uploadNotFound();
      }
      const name = diskName({
        id: upload.id,
        mime_type: upload.preview_mime_type,
        storage_key: upload.preview_storage_key,
      });
      const stored = await diskStore.putNamedFromStream({
        fileName: name,
        mimeType: upload.preview_mime_type,
        stream,
      });
      if (stored.size !== Number(upload.preview_size_bytes)) {
        await diskStore.remove(name);
        throw ChatErrors.uploadMismatch();
      }
      return { ok: true as const };
    },

    /** Checks what storage holds against what was announced, then marks it ready. */
    async complete(userId: string, uploadId: string, storageUploadId?: string) {
      const upload = await repository.findUpload(database, uploadId);
      if (!upload || upload.owner_id !== userId)
        throw ChatErrors.uploadNotFound();
      let previewState = upload.preview_state;
      if (upload.status === "pending") {
        if (hasObjectStorage()) {
          if (storageUploadId) {
            await joinParts(upload.storage_key, storageUploadId);
          }
          const head = await storage.headObject(upload.storage_key);
          if (
            !head ||
            head.contentLength !== Number(upload.size_bytes) ||
            baseMime(head.contentType ?? "") !== upload.mime_type
          ) {
            throw ChatErrors.uploadMismatch();
          }
          if (!(await startsAsItsKind(upload))) throw ChatErrors.voiceBroken();
        } else if (!(await diskStore.get(diskName(upload)))) {
          throw ChatErrors.uploadNotReady();
        }
        // The bubble picture is best-effort: the message still sends
        // without it, and the chat shows the kind's icon.
        if (upload.preview_state === "pending") {
          let previewOk = false;
          if (
            upload.preview_storage_key &&
            upload.preview_mime_type &&
            upload.preview_size_bytes !== null
          ) {
            try {
              if (hasObjectStorage()) {
                const previewHead = await storage.headObject(
                  upload.preview_storage_key,
                );
                previewOk =
                  previewHead !== null &&
                  previewHead !== undefined &&
                  previewHead.contentLength ===
                    Number(upload.preview_size_bytes) &&
                  baseMime(previewHead.contentType ?? "") ===
                    upload.preview_mime_type;
              } else {
                const preview = await diskStore.get(
                  diskName({
                    id: upload.id,
                    mime_type: upload.preview_mime_type,
                    storage_key: upload.preview_storage_key,
                  }),
                );
                previewOk =
                  preview !== null &&
                  preview !== undefined &&
                  preview.size === Number(upload.preview_size_bytes);
              }
            } catch {
              // A storage hiccup must not stop the message sending.
              previewOk = false;
            }
          }
          previewState = previewOk ? "ready" : "failed";
          await repository.setUploadPreviewState(
            database,
            uploadId,
            previewState,
          );
        }
        await repository.markUploadReady(database, uploadId);
      }
      return {
        attachment: present({ ...upload, preview_state: previewState }),
      };
    },

    /**
     * Where to read a file: a signed URL (object storage) or the file itself
     * (development). Only for people who can read the chat, and never for a
     * deleted message's files.
     */
    async read(
      userId: string,
      uploadId: string,
      download: boolean,
      preview = false,
    ) {
      const upload = await repository.findUpload(database, uploadId);
      // Deleted by its sender to free space: gone for everyone.
      if (!upload || upload.removed_at) throw ChatErrors.uploadNotFound();
      if (upload.status !== "attached" && upload.owner_id !== userId) {
        throw ChatErrors.uploadNotFound();
      }
      const ctx = await views.assertCanRead(database, userId, upload.room_id);
      if (upload.message_seq !== null) {
        const message = await repository.findMessage(
          database,
          upload.room_id,
          Number(upload.message_seq),
        );
        if (!message) throw ChatErrors.uploadNotFound();
        // A deleted message's files: only group admins, while it can still
        // be restored.
        if (
          message.deleted_at !== null &&
          (!ctx.canModerate ||
            message.deleted_reason !== "admin" ||
            Date.now() - message.deleted_at.getTime() >
              CHAT_RESTORE_DAYS * DAY_MS)
        ) {
          throw ChatErrors.uploadNotFound();
        }
      }
      if (preview) {
        // A preview that was never stored (or could not be) is not there:
        // the chat shows the kind's icon.
        if (
          upload.preview_state !== "ready" ||
          !upload.preview_storage_key ||
          !upload.preview_mime_type
        ) {
          throw ChatErrors.uploadNotFound();
        }
      }
      // Shown in the page: photos, videos, voice, and documents the app can
      // preview (PDF, plain text, Markdown, CSV, JSON). Everything else is
      // only ever downloaded.
      const inline =
        !download &&
        (upload.kind === "image" ||
          upload.kind === "video" ||
          upload.kind === "audio" ||
          PREVIEWABLE_DOCUMENTS.has(upload.mime_type));
      const disposition = preview
        ? "inline"
        : `${inline ? "inline" : "attachment"}; filename="${upload.file_name.replace(/[^\x20-\x7e]/g, "_")}"`;
      const key = preview ? upload.preview_storage_key! : upload.storage_key;
      const mimeType = preview ? upload.preview_mime_type! : upload.mime_type;

      if (!hasObjectStorage()) {
        const file = await diskStore.get(
          diskName({ id: upload.id, mime_type: mimeType, storage_key: key }),
        );
        if (!file) throw ChatErrors.uploadNotFound();
        return {
          kind: "stream" as const,
          stream: file.stream,
          mimeType,
          size: file.size,
          disposition,
        };
      }
      return signedRedirect(key, disposition);
    },

    /**
     * A group's picture, for anyone who can read the group: the icon its
     * admins set, else the course's picture (a public copy from the CDN, or
     * a signed link when the course's files are private, as for a course
     * that is not published).
     */
    async icon(userId: string, roomId: string) {
      await views.assertCanRead(database, userId, roomId);
      const source = await repository.roomIconSource(database, roomId);
      if (!source || source.kind === "direct")
        throw ChatErrors.uploadNotFound();
      if (source.icon_upload_id) {
        return this.read(userId, source.icon_upload_id, false);
      }
      if (source.media_storage_key && source.media_id) {
        // A public picture: its 240 px copy, made for every course picture
        // and shown the same way on the course pages (about 8 KB, where the
        // original can be half a megabyte). A private one: the size its
        // record lists, else the original, through a signed link.
        const isPublic = !source.media_storage_key
          .replace(/^\/+/, "")
          .startsWith("protected/");
        const key = isPublic
          ? `public/thumbnails/${source.media_id}/240.webp`
          : thumbnailKey(source.media_metadata, source.media_storage_key);
        const publicUrl =
          isPublic && storage.isCdnPublicKey(key)
            ? storage.getPublicObjectUrl(key)
            : null;
        if (publicUrl && /^https?:\/\//.test(publicUrl)) {
          return {
            kind: "redirect" as const,
            url: publicUrl,
            maxAge: DAY_SECONDS,
          };
        }
        if (hasObjectStorage()) return signedRedirect(key);
      }
      const stored = source.thumbnail_url?.trim();
      if (stored && /^https?:\/\//.test(stored)) {
        return { kind: "redirect" as const, url: stored, maxAge: DAY_SECONDS };
      }
      throw ChatErrors.uploadNotFound();
    },

    /** Removes files nobody can read any more (retention job). */
    async purge(limit = 500) {
      const rows = await repository.listRemovableUploads(
        database,
        new Date(Date.now() - DAY_MS),
        new Date(Date.now() - CHAT_RESTORE_DAYS * DAY_MS),
        limit,
      );
      if (rows.length === 0) return 0;
      // The rows go first; a stored object goes only when no row (a
      // forwarded copy) uses it any more, decided in the same transaction.
      const unused = await database.transaction().execute((trx) =>
        repository.deleteUploadsKeepingShared(
          trx,
          rows.map((row) => row.id),
        ),
      );
      if (hasObjectStorage()) {
        await storage.deleteObjects(unused);
      } else {
        for (const key of unused) {
          await diskStore.remove(key.split("/").pop()!);
        }
      }
      return rows.length;
    },
  };
}

export type UploadsService = ReturnType<typeof createUploadsService>;
