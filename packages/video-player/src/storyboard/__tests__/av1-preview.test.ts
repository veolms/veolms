/// <reference types="node" />
/**
 * The seek preview can also come as a raw AV1 stream (about 40% smaller):
 * the index carries it as `videoAv1`, and its chunks are split into
 * pictures at each temporal delimiter OBU.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { splitTemporalUnits } from "../PreviewVideoFrames.ts";
import { parseSpriteStoryboardIndex } from "../spriteStoryboardIndex.ts";

/** One OBU with its size field: type, then `payload` bytes. */
const obu = (type: number, payload: number[]) => [
  (type << 3) | 0b10,
  payload.length,
  ...payload,
];
const TD = obu(2, []);
const SEQUENCE = obu(1, [0, 0, 0]);
const FRAME = (byte: number) => obu(6, [byte, byte, byte, byte]);

describe("splitting an AV1 preview into pictures", () => {
  it("cuts at every temporal delimiter, keeping the headers with their picture", () => {
    const stream = Uint8Array.from([
      ...TD,
      ...SEQUENCE,
      ...FRAME(1),
      ...TD,
      ...FRAME(2),
      ...TD,
      ...FRAME(3),
    ]);
    const pictures = splitTemporalUnits(stream);
    assert.equal(pictures.length, 3);
    assert.deepEqual([...pictures[0]!], [...TD, ...SEQUENCE, ...FRAME(1)]);
    assert.deepEqual([...pictures[2]!], [...TD, ...FRAME(3)]);
  });

  it("reads sizes longer than one byte", () => {
    const big = Array.from({ length: 200 }, (_, i) => i & 0xff);
    // 200 = 0xC8: LEB128 0xC8 0x01
    const frame = [(6 << 3) | 0b10, 0xc8, 0x01, ...big];
    const pictures = splitTemporalUnits(
      Uint8Array.from([...TD, ...frame, ...TD, ...FRAME(9)]),
    );
    assert.equal(pictures.length, 2);
    assert.equal(pictures[0]!.length, TD.length + frame.length);
  });
});

describe("the storyboard index", () => {
  const base = {
    version: 1,
    duration: 40,
    coarse: {
      interval: 5,
      width: 160,
      height: 90,
      columns: 10,
      rows: 10,
      frameCount: 8,
      sheets: ["coarse-000.webp"],
    },
  };
  const preview = (codec: string, file: string) => ({
    file,
    codec,
    width: 480,
    height: 270,
    interval: 1,
    frameCount: 40,
    gopFrames: 20,
    gopOffsets: [0, 500],
    bytes: 900,
  });

  it("keeps the AV1 preview next to the H.264 one", () => {
    const index = parseSpriteStoryboardIndex({
      ...base,
      video: preview("avc1.4d401e", "preview.h264"),
      videoAv1: preview("av01.0.00M.08", "preview.obu"),
    });
    assert.equal(index?.video?.file, "preview.h264");
    assert.equal(index?.videoAv1?.codec, "av01.0.00M.08");
  });

  it("leaves out an AV1 entry with a codec that is not AV1, and keeps the rest", () => {
    const index = parseSpriteStoryboardIndex({
      ...base,
      video: preview("avc1.4d401e", "preview.h264"),
      videoAv1: preview("avc1.4d401e", "preview.obu"),
    });
    assert.equal(index?.videoAv1, undefined);
    assert.equal(index?.video?.file, "preview.h264");
  });
});
