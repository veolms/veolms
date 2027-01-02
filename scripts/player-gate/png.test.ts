import assert from "node:assert/strict";
import { describe, it } from "node:test";
import zlib from "node:zlib";

import {
  colourShares,
  patternSeconds,
  readPng,
} from "../../apps/web/tests/player-gate/support/png.ts";

/** A PNG of `rows` of RGB pixels, each row written with the given filter. */
function png(rows: number[][][], filters: number[]): Buffer {
  const width = rows[0]?.length ?? 0;
  const plain = rows.map((row) => row.flat());
  const lines = plain.map((line, y) => {
    const filter = filters[y] ?? 0;
    const up = plain[y - 1];
    return [
      filter,
      ...line.map((value, x) => {
        const left = x >= 3 ? (line[x - 3] ?? 0) : 0;
        const above = up?.[x] ?? 0;
        const corner = x >= 3 ? (up?.[x - 3] ?? 0) : 0;
        const estimate = left + above - corner;
        const paeth =
          Math.abs(estimate - left) <= Math.abs(estimate - above) &&
          Math.abs(estimate - left) <= Math.abs(estimate - corner)
            ? left
            : Math.abs(estimate - above) <= Math.abs(estimate - corner)
              ? above
              : corner;
        const predicted = [0, left, above, (left + above) >> 1, paeth][filter];
        return (value - (predicted ?? 0)) & 255;
      }),
    ];
  });
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "latin1");
    return Buffer.concat([head, body, Buffer.alloc(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(rows.length, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(Buffer.from(lines.flat()))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("what a screenshot of the player shows", () => {
  const green = [10, 200, 20];
  const blue = [5, 60, 250];
  const black = [3, 3, 3];
  const grey = [128, 130, 120];

  it("reads a PNG whatever filter each row was written with", () => {
    const rows = [
      [green, blue, black, grey],
      [grey, green, blue, black],
      [black, grey, green, blue],
      [blue, black, grey, green],
      [green, green, blue, blue],
    ];
    const picture = readPng(png(rows, [0, 1, 2, 3, 4]));
    assert.equal(picture.width, 4);
    assert.equal(picture.height, 5);
    assert.deepEqual([...picture.data], rows.flat(2));
  });

  it("tells the local lesson's two pictures, and black, apart", () => {
    const of = (pixels: number[][]) =>
      colourShares(readPng(png([pixels], [0])));
    assert.deepEqual(of([green, green, green, grey]), {
      green: 0.75,
      blue: 0,
      dark: 0,
    });
    assert.deepEqual(of([blue, blue, blue, blue]), {
      green: 0,
      blue: 1,
      dark: 0,
    });
    assert.deepEqual(of([black, black, grey, green]), {
      green: 0.25,
      blue: 0,
      dark: 0.5,
    });
  });

  it("reads the lesson time from where the pattern stands on its ground", () => {
    // 48 x 27, as a screenshot: the pattern is 12 wide in rows 10 to 16
    // and stands 4.5 pixels further right with every second.
    const shot = (ground: number[], patternX: number | null) =>
      readPng(
        png(
          Array.from({ length: 27 }, (_, y) =>
            Array.from({ length: 48 }, (_, x) =>
              patternX !== null &&
              y >= 10 &&
              y < 17 &&
              x >= patternX &&
              x < patternX + 12
                ? grey
                : ground,
            ),
          ),
          [],
        ),
      );
    assert.equal(patternSeconds(shot(green, 0)), 0);
    assert.equal(patternSeconds(shot(green, 18)), 4);
    assert.equal(patternSeconds(shot(blue, 27)), 6);
    // No pattern, no ground, or a layer over most of it: no lesson time.
    assert.equal(patternSeconds(shot(green, null)), undefined);
    assert.equal(patternSeconds(shot(black, 18)), undefined);
    assert.equal(patternSeconds(shot(grey, null)), undefined);
  });
});
