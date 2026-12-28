/// <reference types="node" />
/**
 * When the loader is up, the play button in the middle is away, and the
 * other way round: never both. Recorded 2026-12-19 on a phone: after a drag
 * on the timeline the buttons came back before the loader left, and the
 * spinner turned over them.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isLoaderUp, isSeekAwaitingData } from "../playbackStall";

type Media = Parameters<typeof isLoaderUp>[0];

/** A video playing at 100 s with 10 s buffered ahead of it. */
const playing = (over: Partial<Media> = {}): Media => ({
  buffered: [{ start: 90, end: 110 }],
  buffering: false,
  bufferingHold: false,
  currentTime: 100,
  ended: false,
  lifecycle: "ready",
  paused: false,
  playing: true,
  seeking: false,
  ...over,
});

describe("isSeekAwaitingData", () => {
  it("is true while a seek lands where nothing is buffered", () => {
    assert.equal(
      isSeekAwaitingData(playing({ currentTime: 500, seeking: true })),
      true,
    );
  });

  it("is false when the seek lands in buffered media, or there is no seek", () => {
    assert.equal(isSeekAwaitingData(playing({ seeking: true })), false);
    assert.equal(isSeekAwaitingData(playing({ currentTime: 500 })), false);
  });

  it("is false for a video that has ended", () => {
    assert.equal(
      isSeekAwaitingData(
        playing({ currentTime: 500, ended: true, seeking: true }),
      ),
      false,
    );
  });
});

describe("isLoaderUp", () => {
  it("is false for a playing video with media ahead", () => {
    assert.equal(isLoaderUp(playing()), false);
  });

  it("is false for a paused video, so its play button stays", () => {
    assert.equal(isLoaderUp(playing({ paused: true, playing: false })), false);
  });

  it("is false for a video that has ended (replay button stays)", () => {
    assert.equal(
      isLoaderUp(playing({ ended: true, paused: true, playing: false })),
      false,
    );
  });

  it("is true from the moment a seek to unfetched media begins, paused or playing", () => {
    const seek = { currentTime: 500, seeking: true };
    assert.equal(isLoaderUp(playing(seek)), true);
    assert.equal(
      isLoaderUp(playing({ ...seek, paused: true, playing: false })),
      true,
    );
  });

  it("is false again once the seek's data is there", () => {
    assert.equal(
      isLoaderUp(
        playing({
          buffered: [{ start: 499, end: 520 }],
          currentTime: 500,
          seeking: false,
        }),
      ),
      false,
    );
  });

  it("is true while the video is opening, or a play has not begun", () => {
    assert.equal(isLoaderUp(playing({ lifecycle: "loading" })), true);
    assert.equal(isLoaderUp(playing({ playing: false })), true);
  });

  it("is true while playback is held up for data", () => {
    assert.equal(
      isLoaderUp(playing({ buffered: [], buffering: true, currentTime: 500 })),
      true,
    );
    assert.equal(isLoaderUp(playing({ bufferingHold: true })), true);
  });
});
