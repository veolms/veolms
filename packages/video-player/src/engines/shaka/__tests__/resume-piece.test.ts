/// <reference types="node" />
/**
 * A lesson resumed at 68.57 s needs the piece that runs from 68 to 72 s.
 * Shaka looks 2 s before the asked place, in case a playlist's times are
 * wrong, and so fetched the piece from 64 s first: nothing in it can be
 * shown, and the picture waited for two pieces instead of one. Run against
 * the lookup in the Shaka build the player ships.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

import type { VideoSource } from "../../../core/types";
import {
  configureShakaPlayer,
  type ShakaPlayerLike,
  type ShakaRuntimeLike,
} from "../shaka-internal";

const compiled = readFileSync(
  createRequire(import.meta.url).resolve("shaka-player"),
  "utf8",
);
const PIECE_SECONDS = 4;

/** The streaming settings the player gives Shaka for a lesson. */
function streamingSettings(): Record<string, unknown> {
  let streaming: Record<string, unknown> = {};
  const player = {
    resetConfiguration() {},
    configure(configuration: { streaming: Record<string, unknown> }) {
      streaming = configuration.streaming;
      return true;
    },
  } as unknown as ShakaPlayerLike;
  configureShakaPlayer(
    player,
    { src: "https://cdn.example.test/manifest.mpd" } as unknown as VideoSource,
    {} as unknown as ShakaRuntimeLike,
  );
  return streaming;
}

/** Where the first piece starts that Shaka fetches for a start at `place`. */
function firstPieceStart(place: number): number {
  const source = /function Uo\(a,b,c,d\)\{.*?return a\}/su.exec(compiled)?.[0];
  assert.ok(source, "Shaka's piece lookup was not found");
  const lookup = new Function("Lo", `${source}; return Uo;`)(() => false) as (
    engine: object,
    state: object,
    place: number,
    held: null,
  ) => { start: number };
  const engine = {
    // Shaka's own default, unless the player sets it.
    i: { inaccurateManifestTolerance: 2, ...streamingSettings() },
    j: { sequenceMode: false, type: "DASH" },
    g: { W: { getDuration: () => 264 }, eb: () => 1 },
  };
  const segmentIndex = {
    Yb: (time: number) => ({
      next: () => ({
        value: {
          start: Math.floor(time / PIECE_SECONDS) * PIECE_SECONDS,
          tc: () => 0,
        },
      }),
    }),
  };
  return lookup(engine, { stream: { segmentIndex } }, place, null).start;
}

describe("the first piece fetched for a lesson resumed in the middle", () => {
  it("is the one that holds the place, early in it too", () => {
    assert.equal(firstPieceStart(68.57), 68);
    assert.equal(firstPieceStart(69.9), 68);
    assert.equal(firstPieceStart(71.4), 68);
  });

  it("is the one before within a tenth of a second of the cut", () => {
    // A playlist's times may be a frame or two off.
    assert.equal(firstPieceStart(68.05), 64);
  });

  it("is the first piece from the start", () => {
    assert.equal(firstPieceStart(0), 0);
  });
});
