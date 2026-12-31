/// <reference types="node" />
/**
 * A video that should be playing and stands still. Measured on a two-core
 * computer in December 2026: 4 stops, 14 of 28 s, and no loader for any of
 * them, because data lay at the playhead and no `waiting` rule applied.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  isWaitingForMedia,
  PLAYBACK_FREEZE_MS,
  PlaybackFreezeDetector,
} from "../playbackStall";

/** Feeds a sample every `stepMs`; `speed` is how fast the playhead runs. */
function watch(stepMs = 250) {
  const detector = new PlaybackFreezeDetector();
  let now = 0;
  let currentTime = 100;
  detector.reset(now);
  return {
    detector,
    get now() {
      return now;
    },
    /** One sample later, the playhead having run at `speed`. */
    step(speed: number, wanted = true): boolean {
      now += stepMs;
      currentTime += (stepMs / 1000) * speed;
      return detector.sample({ now, currentTime, wanted });
    },
  };
}

describe("a playhead that moves is not frozen", () => {
  for (const speed of [1, 0.25, 0.0625, 16]) {
    it(`at ${speed}x`, () => {
      const video = watch();
      for (let i = 0; i < 40; i += 1) assert.equal(video.step(speed), false);
    });
  }

  it("when it stops for less than half a second", () => {
    const video = watch();
    video.step(1);
    assert.equal(video.step(0), false);
    assert.equal(video.step(1), false);
    assert.equal(video.step(0), false);
    assert.equal(video.step(1), false);
  });
});

describe("a playhead that stands still", () => {
  it("is frozen once it has stood for half a second, not sooner", () => {
    const video = watch();
    video.step(1);
    const stoodFrom = video.now;
    while (!video.step(0)) {
      assert.ok(video.now - stoodFrom < PLAYBACK_FREEZE_MS + 250);
    }
    assert.ok(video.now - stoodFrom >= PLAYBACK_FREEZE_MS);
  });

  it("is frozen from the first samples on: a start that never moves", () => {
    const video = watch();
    assert.equal(video.step(0), false);
    assert.equal(video.step(0), false);
    assert.equal(video.step(0), true);
  });

  it("is no longer frozen the moment it moves again", () => {
    const video = watch();
    for (let i = 0; i < 6; i += 1) video.step(0);
    assert.equal(video.step(0), true);
    assert.equal(video.step(1), false);
  });

  it("is not frozen while play is not wanted, however long", () => {
    const video = watch();
    for (let i = 0; i < 40; i += 1) {
      assert.equal(video.step(0, false), false);
    }
  });

  it("counts from when play is wanted again, not from before", () => {
    const video = watch();
    for (let i = 0; i < 40; i += 1) video.step(0, false);
    // The page comes back into view, or a seek ends.
    assert.equal(video.step(0), false);
    assert.equal(video.step(0), false);
    assert.equal(video.step(0), true);
  });

  it("is not frozen during a grace it was given, and counts from its end", () => {
    const video = watch();
    video.step(1);
    video.detector.reset(video.now, 5_000);
    const graceEnd = video.now + 5_000;
    // The last of these is the first look after the grace.
    while (video.now < graceEnd) assert.equal(video.step(0), false);
    assert.equal(video.step(0), false);
    assert.equal(video.step(0), true);
  });

  // A computer too busy to play is too busy for a look every 250 ms.
  it("stays frozen when the looks come seconds apart on a busy computer", () => {
    const busy = new PlaybackFreezeDetector();
    busy.reset(0);
    const look = (now: number) =>
      busy.sample({ now, currentTime: 5, wanted: true });
    look(250);
    look(500);
    assert.equal(look(750), true);
    for (const now of [2_100, 4_300, 8_000]) assert.equal(look(now), true);
  });

  // The computer slept, or the page was held: nothing is known of the gap.
  it("starts over when two looks are more than 5 s apart", () => {
    const again = new PlaybackFreezeDetector();
    again.reset(0);
    const look = (now: number) =>
      again.sample({ now, currentTime: 5, wanted: true });
    look(250);
    look(500);
    // Ten seconds are missing: the count begins at the look after.
    assert.equal(look(10_500), false);
    assert.equal(look(10_750), false);
    assert.equal(look(11_000), false);
    assert.equal(look(11_250), true);
  });
});

describe("the loader and a frozen video", () => {
  type Media = Parameters<typeof isWaitingForMedia>[0];
  const media = (over: Partial<Media> = {}): Media => ({
    awaitingPicture: false,
    buffered: [{ start: 90, end: 110 }],
    buffering: false,
    bufferingHold: false,
    currentTime: 100,
    ended: false,
    error: null,
    frozen: true,
    lifecycle: "ready",
    paused: false,
    playing: true,
    seeking: false,
    ...over,
  });

  it("waits for a frozen video with data at the playhead", () => {
    assert.equal(isWaitingForMedia(media(), false), true);
    assert.equal(isWaitingForMedia(media({ frozen: false }), false), false);
  });

  it("does not wait for one that is paused, ended, failed or being dragged", () => {
    assert.equal(
      isWaitingForMedia(media({ paused: true, playing: false }), false),
      false,
    );
    assert.equal(
      isWaitingForMedia(media({ ended: true, playing: false }), false),
      false,
    );
    const error = { code: "X" } as unknown as Media["error"];
    assert.equal(isWaitingForMedia(media({ error }), false), false);
    assert.equal(isWaitingForMedia(media(), true), false);
  });
});
