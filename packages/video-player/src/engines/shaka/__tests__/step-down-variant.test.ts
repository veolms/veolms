/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { selectStepDownVariant } from "../ShakaVideoEngine";

type Track = { id: number; height: number; bandwidth: number; active: boolean };

function fakePlayer(activeHeight: number, segmentSeconds?: number) {
  const tracks: Track[] = [1080, 720, 480, 360].map((height, id) => ({
    id,
    height,
    bandwidth: height * 1000,
    active: height === activeHeight,
  }));
  const selected: [number, boolean, number][] = [];
  // Segments every `segmentSeconds` from 0, the way Shaka's index answers.
  const segmentIndex = segmentSeconds
    ? {
        find: (time: number) => Math.floor(time / segmentSeconds),
        get: (position: number) => ({
          startTime: position * segmentSeconds,
          endTime: (position + 1) * segmentSeconds,
        }),
      }
    : null;
  const player = {
    getManifest: () =>
      segmentIndex
        ? {
            variants: tracks.map((track) => ({
              id: track.id,
              video: { segmentIndex },
            })),
          }
        : null,
    getVariantTracks: () => tracks,
    getAudioTracks: () => [],
    selectVariantTrack: (
      track: Track,
      clearBuffer: boolean,
      margin: number,
    ) => {
      selected.push([track.height, clearBuffer, margin]);
    },
  };
  return {
    player: player as unknown as Parameters<typeof selectStepDownVariant>[0],
    selected,
  };
}

describe("selectStepDownVariant", () => {
  it("drops the buffer ahead even when the new ABR cap already switched the download", () => {
    // Shaka switches the active variant as soon as the cap is configured, but
    // the video buffered ahead is still the old height.
    const { player, selected } = fakePlayer(720);
    selectStepDownVariant(player, 720, 0);
    assert.deepEqual(selected, [[720, true, 1.5]]);
  });

  it("moves a taller download down to the new height", () => {
    const { player, selected } = fakePlayer(1080);
    selectStepDownVariant(player, 720, 0);
    assert.deepEqual(selected, [[720, true, 1.5]]);
  });

  it("keeps a lower height the connection chose, never raising it", () => {
    const { player, selected } = fakePlayer(360);
    selectStepDownVariant(player, 720, 0);
    assert.deepEqual(selected, [[360, true, 1.5]]);
  });

  it("cuts just past the next segment start, never inside the segment being played", () => {
    // Segments of 6s; at 5s the safe margin reaches 6.5s, inside the segment
    // that began at 6s, so the cut moves to just past 12s.
    const { player, selected } = fakePlayer(1080, 6);
    selectStepDownVariant(player, 720, 5);
    assert.equal(selected.length, 1);
    const [height, clear, margin] = selected[0]!;
    assert.deepEqual([height, clear], [720, true]);
    assert.ok(Math.abs(margin - 7.1) < 1e-9, `margin ${margin}`);
  });
});
