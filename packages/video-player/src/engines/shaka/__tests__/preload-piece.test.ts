/// <reference types="node" />
/**
 * A lesson prepared ahead (hovered, coming next, or the page's first) fetches
 * the piece it will start with. For one resumed at 35 s Shaka 5.2.7 fetched
 * the piece before it, whatever the place in the piece: it took the list
 * position just before the wanted piece for the piece itself. Fixed in newer
 * Shaka; brought over in patches/shaka-player@5.2.7.patch. Run against the
 * lookup in the build the player ships, with Shaka's real piece list.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

const globals = globalThis as unknown as Record<string, unknown>;
globals.window ??= globalThis;
globals.self ??= globalThis;
const require = createRequire(import.meta.url);
const compiled = readFileSync(require.resolve("shaka-player"), "utf8");

type Piece = { startTime: number };
const { media } = require("shaka-player") as {
  media: {
    SegmentIndex: new (pieces: unknown[]) => object;
    SegmentReference: new (...values: unknown[]) => Piece;
  };
};
const PIECE_SECONDS = 4;
const segmentIndex = new media.SegmentIndex(
  Array.from(
    { length: 20 },
    (_, number) =>
      new media.SegmentReference(
        number * PIECE_SECONDS,
        (number + 1) * PIECE_SECONDS,
        () => [`seg-${number}.m4s`],
        0,
        null,
        null,
        0,
        0,
        Number.POSITIVE_INFINITY,
      ),
  ),
);

/** Where the piece starts that a lesson prepared for `place` fetches. */
function preparedPieceStart(place: number): number {
  const source = /g=b\.segmentIndex\.Yb\(f\);h=null;.*?;h\|\|\(h=[^;]*;/su.exec(
    compiled,
  )?.[0];
  assert.ok(source, "Shaka's lookup for a prepared lesson was not found");
  const piece = new Function("b", "f", `let g, h; ${source} return h;`)(
    { segmentIndex },
    place,
  ) as Piece;
  return piece.startTime;
}

describe("the piece fetched for a lesson prepared ahead", () => {
  it("is the one that holds the place it resumes at", () => {
    assert.equal(preparedPieceStart(33), 32);
    assert.equal(preparedPieceStart(35), 32);
    assert.equal(preparedPieceStart(39.9), 36);
  });

  it("is the first one from the start", () => {
    assert.equal(preparedPieceStart(0), 0);
    assert.equal(preparedPieceStart(3), 0);
  });
});
