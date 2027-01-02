import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import {
  BAD_PLAYERS,
  stillPicture,
  type StillUntil,
} from "../../apps/web/tests/player-gate/support/bad-player.ts";

/**
 * The page a fault runs in, as far as the fault looks at it: a player with
 * one video, a clock, and the 100 ms timer run by hand.
 */
function page(until: StillUntil) {
  const video = { readyState: 4, videoWidth: 1920 };
  const canvas = {
    style: { display: "", cssText: "" } as Record<string, string>,
    isConnected: true,
    copies: 0,
    getContext: () => ({ drawImage: () => (canvas.copies += 1) }),
  };
  const state = { video: video as typeof video | null, now: 1_000_000 };
  let tick = () => {};
  const globals = globalThis as Record<string, unknown>;
  const before = {
    document: globals.document,
    setInterval: globals.setInterval,
    now: Date.now,
  };
  globals.document = {
    body: {},
    createElement: () => canvas,
    querySelector: () =>
      state.video && {
        querySelector: () => state.video,
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: 640,
          height: 360,
        }),
      },
  };
  globals.setInterval = (callback: () => void) => {
    tick = callback;
  };
  Date.now = () => state.now;
  stillPicture(until);
  // The fault sets the style as text first; a real element reads it back.
  canvas.style.display = "none";
  return {
    video,
    /** Lets `ms` pass, the timer running every 100 ms. */
    pass(ms: number) {
      for (let passed = 0; passed < ms; passed += 100) {
        state.now += 100;
        tick();
      }
    },
    /** The player leaves the page (a refused lesson shows none). */
    removePlayer: () => (state.video = null),
    stillUp: () => canvas.style.display === "block",
    restore() {
      globals.document = before.document;
      globals.setInterval = before.setInterval;
      Date.now = before.now;
    },
  };
}

describe("the faults put into the page", () => {
  let open: ReturnType<typeof page> | null = null;
  const start = (until: StillUntil) => (open = page(until));
  afterEach(() => open?.restore());

  /** The video plays, then loses its picture, as at a reload. */
  const reloading = (until: StillUntil) => {
    const tab = start(until);
    tab.pass(500);
    assert.equal(tab.stillUp(), false);
    tab.video.readyState = 0;
    tab.pass(200);
    assert.equal(tab.stillUp(), true);
    return tab;
  };

  it("held-picture stays three seconds at least, then goes when a picture is there", () => {
    const tab = reloading("three-seconds");
    tab.video.readyState = 4;
    tab.pass(1_000);
    assert.equal(tab.stillUp(), true);
    tab.pass(2_500);
    assert.equal(tab.stillUp(), false);
  });

  it("still-until-picture goes with the next picture, and only with one", () => {
    const tab = reloading("next-picture");
    tab.pass(5_000);
    assert.equal(tab.stillUp(), true);
    // Whatever lesson it is of: the fault does not ask.
    tab.video.readyState = 4;
    tab.pass(200);
    assert.equal(tab.stillUp(), false);
    // A refused lesson has no player and never a picture: it stays.
    const refused = reloading("next-picture");
    refused.removePlayer();
    refused.pass(20_000);
    assert.equal(refused.stillUp(), true);
  });

  it("still-forever never goes", () => {
    const tab = reloading("never");
    tab.video.readyState = 4;
    tab.pass(60_000);
    assert.equal(tab.stillUp(), true);
  });

  it("names every fault the README promises", () => {
    assert.deepEqual(Object.keys(BAD_PLAYERS).sort(), [
      "held-picture",
      "still-forever",
      "still-until-picture",
      "wrong-place",
    ]);
  });
});
