import assert from "node:assert/strict";
import { test } from "node:test";

import { readImageSize } from "./image-size.ts";

function webp(chunk: string, body: Buffer): Buffer {
  const head = Buffer.alloc(20);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(12 + body.length, 4);
  head.write("WEBP", 8, "latin1");
  head.write(chunk, 12, "latin1");
  head.writeUInt32LE(body.length, 16);
  return Buffer.concat([head, body]);
}

await test("a PNG's size is read from its header", () => {
  const png = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.write("IHDR", 12, "latin1");
  png.writeUInt32BE(1400, 16);
  png.writeUInt32BE(900, 20);
  assert.deepEqual(readImageSize(png, "image/png"), {
    width: 1400,
    height: 900,
  });
  png[0] = 0;
  assert.equal(
    readImageSize(png, "image/png"),
    null,
    "not a PNG's first bytes",
  );
});

await test("a JPEG's size is read past its metadata", () => {
  const metadata = Buffer.alloc(2 + 60_000);
  metadata.writeUInt16BE(0xffe1, 0);
  metadata.writeUInt16BE(60_000, 2);
  const frame = Buffer.alloc(19);
  frame.writeUInt16BE(0xffc2, 0);
  frame.writeUInt16BE(17, 2);
  frame.writeUInt16BE(900, 5);
  frame.writeUInt16BE(1400, 7);
  const start = Buffer.from([0xff, 0xd8]);
  // Any number of extra 0xff bytes may stand before a marker.
  const fill = Buffer.from([0xff, 0xff]);
  for (const jpeg of [
    Buffer.concat([start, metadata, frame]),
    Buffer.concat([start, metadata, fill, frame]),
  ]) {
    assert.deepEqual(readImageSize(jpeg, "image/jpeg"), {
      width: 1400,
      height: 900,
    });
  }
  const noStart = Buffer.concat([Buffer.alloc(2), metadata, frame]);
  assert.equal(readImageSize(noStart, "image/jpeg"), null);
});

await test("a WebP's size is read from each of its three kinds", () => {
  const extended = Buffer.alloc(10);
  extended.writeUIntLE(1399, 4, 3);
  extended.writeUIntLE(899, 7, 3);
  const lossy = Buffer.alloc(10);
  lossy.writeUIntBE(0x9d012a, 3, 3);
  lossy.writeUInt16LE(1400, 6);
  lossy.writeUInt16LE(900, 8);
  const lossless = Buffer.alloc(10);
  lossless[0] = 0x2f;
  lossless.writeUInt32LE(1399 | (899 << 14), 1);
  for (const file of [
    webp("VP8X", extended),
    webp("VP8 ", lossy),
    webp("VP8L", lossless),
  ]) {
    assert.deepEqual(readImageSize(file, "image/webp"), {
      width: 1400,
      height: 900,
    });
  }
});

await test("a WebP of one colour is smaller than other WebP headers", () => {
  const body = Buffer.alloc(8);
  body[0] = 0x2f;
  body.writeUInt32LE(1399 | (1399 << 14), 1);
  const file = webp("VP8L", body);
  assert.equal(file.length, 28);
  assert.deepEqual(readImageSize(file, "image/webp"), {
    width: 1400,
    height: 1400,
  });
  assert.equal(readImageSize(file.subarray(0, 24), "image/webp"), null);
  assert.equal(readImageSize(webp("VP8X", body), "image/webp"), null);
  assert.equal(readImageSize(webp("VP8 ", body), "image/webp"), null);
});

await test("a file that is not what it says has no size", () => {
  const text = Buffer.from("<html>".repeat(20));
  assert.equal(readImageSize(text, "image/png"), null);
  assert.equal(readImageSize(text, "image/jpeg"), null);
  assert.equal(readImageSize(text, "image/webp"), null);
  assert.equal(readImageSize(Buffer.alloc(0), "image/webp"), null);
});
