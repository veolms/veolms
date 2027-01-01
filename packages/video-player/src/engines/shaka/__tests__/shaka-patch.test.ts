/// <reference types="node" />
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

// The player runs Shaka's minified build with patches/shaka-player@5.2.7.patch
// (16 and 29 Dec 2026). A Shaka upgrade drops the patch: re-check its bugs on
// the new version (docs/video-hls-av-sync.md) and patch it again.
const compiled = readFileSync(
  createRequire(import.meta.url).resolve("shaka-player"),
  "utf8",
);

describe("patched Shaka build", () => {
  it("places split muxed TS audio by the segment's own head start", () => {
    assert.ok(compiled.includes("veoV[0].pts/9E4-v"));
  });

  it("re-anchors the next append after a buffer cut ahead of the playhead", () => {
    assert.ok(compiled.includes("d?(b.kd=!0,e=a.g.Zb()"));
  });

  it("counts a DASH piece's size in bytes, not bits", () => {
    const source = /function yk\(a\)\{.*?return null\}/su.exec(compiled)?.[0];
    assert.ok(source, "Shaka's size of a piece was not found");
    const sizeOf = new Function(`${source}; return yk;`)() as (
      piece: object,
    ) => number;
    // 4 s of 2 Mbit/s are 1 MB.
    assert.equal(
      sizeOf({ bandwidth: 2_000_000, startTime: 8, endTime: 12, h: [] }),
      1_000_000,
    );
  });

  describe("drops the piece under way for one of another quality", () => {
    const source = /k\?\(\(l=l\.ia\).*?:g=!0/su.exec(compiled)?.[0];
    const ask = (options: {
      heldSeconds: number;
      line: number;
      leftBytes: number;
      newBytes: number;
      automatic?: boolean;
      rate?: number;
    }): boolean => {
      assert.ok(source, "Shaka's decision was not found");
      return new Function(
        "a, b, k",
        `let g = 0, h = ${options.heldSeconds}, l = {}; ${source}; return g;`,
      )(
        {
          g: {
            getBandwidthEstimate: () => options.line,
            // getPlaybackRate
            eb: () => options.rate ?? 1,
          },
          i: { rebufferingGoal: 1.5 },
        },
        {
          Fg: options.automatic ?? true,
          ab: { h: { g: options.leftBytes } },
        },
        options.newBytes,
      ) as boolean;
    };

    it("when it would come too late and the other one sooner", () => {
      const slow = { heldSeconds: 4, line: 1_000_000, newBytes: 350_000 };
      assert.equal(ask({ ...slow, leftBytes: 900_000 }), true);
    });

    it("but not when it still comes in time", () => {
      const deep = { heldSeconds: 20, line: 1_000_000, newBytes: 350_000 };
      assert.equal(ask({ ...deep, leftBytes: 900_000 }), false);
    });

    it("counting the video held for as long as it lasts at the speed it plays", () => {
      // 12 s held, 7.2 s to go.
      const piece = { heldSeconds: 12, line: 1_000_000, newBytes: 350_000 };
      assert.equal(ask({ ...piece, leftBytes: 900_000 }), false);
      assert.equal(ask({ ...piece, leftBytes: 900_000, rate: 2 }), true);
      assert.equal(ask({ ...piece, leftBytes: 900_000, rate: 0.5 }), false);
    });

    it("nor when less of it is left than the other one weighs", () => {
      const nearlyThere = { heldSeconds: 4, line: 1_000_000 };
      assert.equal(
        ask({ ...nearlyThere, leftBytes: 100_000, newBytes: 350_000 }),
        false,
      );
    });

    it("and at once, as before, for a quality picked by hand", () => {
      const deep = { heldSeconds: 20, line: 8_000_000, automatic: false };
      assert.equal(
        ask({ ...deep, leftBytes: 100_000, newBytes: 1_000_000 }),
        true,
      );
      // At any speed: the pick is not to wait for the old piece's end.
      assert.equal(
        ask({ ...deep, leftBytes: 100_000, newBytes: 1_000_000, rate: 16 }),
        true,
      );
    });
  });
});
