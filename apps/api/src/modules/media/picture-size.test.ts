import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";

import { createMediaService } from "./media.service.ts";

/** The start of a 1400 x 900 JPEG, after this many blocks of metadata. */
function jpeg(metadataBlocks: number): Buffer {
  const metadata = Buffer.alloc(2 + 60_000);
  metadata.writeUInt16BE(0xffe2, 0);
  metadata.writeUInt16BE(60_000, 2);
  const frame = Buffer.alloc(19);
  frame.writeUInt16BE(0xffc2, 0);
  frame.writeUInt16BE(17, 2);
  frame.writeUInt16BE(900, 5);
  frame.writeUInt16BE(1400, 7);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    ...Array.from({ length: metadataBlocks }, () => metadata),
    frame,
  ]);
}

/** The size read from a stored file, and how often storage was asked. */
async function sizeOf(file: Buffer, mimeType: string) {
  let reads = 0;
  const service = createMediaService({
    database: {} as never,
    services: {
      config: {},
      storage: {
        getObject: async (_key: string, options: { range: string }) => {
          reads += 1;
          const [, last] = /^bytes=0-(\d+)$/u.exec(options.range)!;
          return { body: Readable.from([file.subarray(0, Number(last) + 1)]) };
        },
      },
    } as never,
  });
  const size = await service.readPictureSize({
    mime_type: mimeType,
    storage_key: "public/thumbnails/a/original",
  });
  return { size, reads };
}

await test("a JPEG's size is found behind up to a megabyte of metadata", async () => {
  const size = { width: 1400, height: 900 };
  assert.deepEqual(await sizeOf(jpeg(1), "image/jpeg"), { size, reads: 1 });
  assert.deepEqual(await sizeOf(jpeg(15), "image/jpeg"), { size, reads: 2 });
  const tooFar = { size: null, reads: 2 };
  assert.deepEqual(await sizeOf(jpeg(20), "image/jpeg"), tooFar);
});

await test("a file that is no picture is not read again", async () => {
  const text = Buffer.alloc(900_000, "text");
  assert.deepEqual(await sizeOf(text, "image/png"), { size: null, reads: 1 });
  const small = Buffer.from("not a JPEG");
  assert.deepEqual(await sizeOf(small, "image/jpeg"), { size: null, reads: 1 });
});
