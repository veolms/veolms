import { test } from "node:test";
import assert from "node:assert/strict";
import {
  multipartUploadStartRequestSchema,
  SINGLE_PUT_MAX_BYTES,
} from "@veolms/contracts";
import { createMediaService } from "./media.service.ts";

const OWNER_ID = "cde2df45-e73d-5746-85a0-7b2a58e84986";
const PART = 8 * 1024 * 1024;
const logger = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  child: () => logger,
};

/**
 * Storage behind Cloudflare refuses a request body over 100 MB, so a large
 * audio or document file goes up in parts like a video does, and is then
 * confirmed as its own type: no transcoding, no video job.
 */
function setup(asset: Record<string, unknown>, head = "ID3\u0004") {
  const inserted: Array<{ table: string; values: Record<string, unknown> }> =
    [];
  const db = {
    selectFrom() {
      const query = {
        select: () => query,
        selectAll: () => query,
        leftJoin: () => query,
        innerJoin: () => query,
        where: () => query,
        limit: () => query,
        async executeTakeFirst() {
          return { ...asset };
        },
        async execute() {
          return [];
        },
      };
      return query;
    },
    updateTable(table: string) {
      let values: Record<string, unknown> = {};
      const query = {
        set(value: Record<string, unknown>) {
          values = value;
          return query;
        },
        where: () => query,
        async execute() {
          if (table === "media_assets") Object.assign(asset, values);
        },
      };
      return query;
    },
    insertInto(table: string) {
      const query = {
        values(values: Record<string, unknown>) {
          inserted.push({ table, values });
          return query;
        },
        onConflict: () => query,
        returning: () => query,
        async execute() {},
        async executeTakeFirst() {},
      };
      return query;
    },
  };
  const size = Number(asset.size_bytes);
  const storage = {
    createMultipartUpload: async () => "upload-1",
    ensureBucketCors: async () => {},
    getPresignedPutUrl: async () => "https://storage.example/put",
    listMultipartUploadParts: async () =>
      Array.from({ length: Math.ceil(size / PART) }, (_, index) => ({
        partNumber: index + 1,
        etag: `e${index + 1}`,
        size: Math.min(PART, size - index * PART),
      })),
    completeMultipartUpload: async () => {},
    headObject: async () => ({
      contentType: asset.mime_type,
      contentLength: size,
    }),
    getObject: async () => ({ body: [Buffer.from(head, "latin1")] }),
    deleteObject: async () => {},
  };
  const service = createMediaService({
    database: db as never,
    services: { config: {}, storage } as never,
  });
  return { service, inserted };
}

const audio = {
  filename: "talk.mp3",
  contentType: "audio/mpeg",
  fileSize: SINGLE_PUT_MAX_BYTES + 1,
  type: "audio" as const,
  visibility: "protected" as const,
};

void test("the contract accepts a resumable upload of any type", () => {
  assert.equal(
    multipartUploadStartRequestSchema.safeParse(audio).success,
    true,
  );
  assert.equal(
    multipartUploadStartRequestSchema.safeParse({
      ...audio,
      type: "document",
      contentType: "application/pdf",
    }).success,
    true,
  );
});

void test("a large audio file starts and completes in parts without a video job", async () => {
  const asset: Record<string, unknown> = {
    id: "x",
    owner_id: OWNER_ID,
    type: "audio",
    status: "uploading",
    storage_key: "protected/media/o/talk.mp3",
    mime_type: "audio/mpeg",
    size_bytes: audio.fileSize,
    upload_id: "upload-1",
    upload_part_size: PART,
  };
  const { service, inserted } = setup(asset);

  const started = await service.startMultipartUpload(
    OWNER_ID,
    audio,
    logger as never,
  );
  assert.equal(started.partSize, PART);
  assert.equal(started.totalParts, Math.ceil(audio.fileSize / PART));
  assert.deepEqual(
    inserted.map((row) => [row.table, row.values.type]),
    [["media_assets", "audio"]],
  );

  const done = await service.completeMultipartUpload(
    started.mediaAssetId,
    OWNER_ID,
    logger as never,
    ["admin"],
  );
  assert.equal(done.status, "uploaded");
  assert.equal(asset.status, "uploaded");
  assert.deepEqual(
    inserted.map((row) => row.table),
    ["media_assets"],
    "no video job is queued",
  );
});

void test("a multipart upload is type-checked by its bytes as a single one is", async () => {
  const asset: Record<string, unknown> = {
    id: "x",
    owner_id: OWNER_ID,
    type: "audio",
    status: "uploading",
    storage_key: "protected/media/o/talk.mp3",
    mime_type: "audio/mpeg",
    size_bytes: audio.fileSize,
    upload_id: "upload-1",
    upload_part_size: PART,
  };
  const { service } = setup(asset, "<html><script>");
  await assert.rejects(
    service.completeMultipartUpload("x", OWNER_ID, logger as never, ["admin"]),
    { code: "FILE_TYPE_MISMATCH" },
  );
  assert.equal(asset.status, "uploading");
});

void test("one presigned request is refused above SINGLE_PUT_MAX_BYTES", async () => {
  const { service, inserted } = setup({});
  await assert.rejects(service.presignMediaUpload(OWNER_ID, audio), {
    statusCode: 400,
    code: "USE_MULTIPART_UPLOAD",
  });
  assert.equal(inserted.length, 0);

  const ok = await service.presignMediaUpload(OWNER_ID, {
    ...audio,
    fileSize: SINGLE_PUT_MAX_BYTES,
  });
  assert.equal(ok.uploadUrl, "https://storage.example/put");
  assert.deepEqual(
    inserted.map((row) => row.table),
    ["media_assets"],
  );
});

void test("a video still starts in parts as before", async () => {
  const { service, inserted } = setup({});
  const started = await service.startMultipartUpload(
    OWNER_ID,
    {
      filename: "lesson.mp4",
      contentType: "video/mp4",
      fileSize: 3 * PART,
      type: "video",
      visibility: "protected",
    },
    logger as never,
  );
  assert.equal(started.partSize, PART);
  assert.equal(started.totalParts, 3);
  assert.deepEqual(
    inserted.map((row) => [row.table, row.values.type]),
    [["media_assets", "video"]],
  );
});
