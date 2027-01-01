/// <reference types="node" />
/**
 * What the loader waits for. It is drawn once a wait has lasted half a
 * second (see loadingWait.ts), so a wait that ends sooner shows nothing.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isLoaderUp, isWaitingForMedia } from "../playbackStall";

type Media = Parameters<typeof isWaitingForMedia>[0];

/** A video playing at 100 s with 10 s buffered ahead, its picture drawn. */
const playing = (over: Partial<Media> = {}): Media => ({
  awaitingPicture: false,
  buffered: [{ start: 90, end: 110 }],
  buffering: false,
  bufferingHold: false,
  currentTime: 100,
  ended: false,
  error: null,
  frozen: false,
  lifecycle: "ready",
  paused: false,
  playing: true,
  seeking: false,
  ...over,
});

const waits = (over: Partial<Media> = {}, scrubbing = false) =>
  isWaitingForMedia(playing(over), scrubbing);

describe("the loader does not wait", () => {
  it("for a video that plays", () => {
    assert.equal(waits(), false);
  });

  it("for a paused video, with its picture or without", () => {
    assert.equal(waits({ paused: true, playing: false }), false);
    assert.equal(
      waits({ awaitingPicture: true, paused: true, playing: false }),
      false,
    );
  });

  it("for a video that has ended", () => {
    assert.equal(
      waits({ awaitingPicture: true, ended: true, playing: false }),
      false,
    );
  });

  it("over an error, or during a drag on the timeline", () => {
    const error = { code: "X" } as unknown as Media["error"];
    assert.equal(waits({ awaitingPicture: true, error }), false);
    assert.equal(waits({ awaitingPicture: true }, true), false);
    assert.equal(waits({ error, lifecycle: "loading" }), false);
  });
});

describe("the loader waits", () => {
  it("while a video loads or is taken off", () => {
    for (const lifecycle of ["idle", "attached", "loading", "unloading"]) {
      assert.equal(waits({ lifecycle } as Partial<Media>), true, lifecycle);
    }
  });

  it("while play is asked for and has not begun", () => {
    assert.equal(waits({ playing: false }), true);
  });

  it("during a seek", () => {
    assert.equal(waits({ seeking: true }), true);
    assert.equal(waits({ paused: true, playing: false, seeking: true }), true);
  });

  it("while playback is held up for data", () => {
    assert.equal(waits({ bufferingHold: true }), true);
    assert.equal(waits({ buffered: [], buffering: true }), true);
  });

  // Black without a loader: the video counted as playing and had data at
  // the playhead, and its first frame was seconds away.
  it("until the picture of a video that plays is drawn, however much is buffered", () => {
    assert.equal(waits({ awaitingPicture: true }), true);
    assert.equal(
      waits({
        awaitingPicture: true,
        buffered: [{ start: 0, end: 600 }],
        currentTime: 0,
      }),
      true,
    );
  });
});

// The play button in the middle is away whenever the loader is up or about
// to be: over a black picture it reads as "press play".
describe("the middle play button and a picture not yet drawn", () => {
  it("is away while a video that plays has no picture", () => {
    assert.equal(isLoaderUp(playing({ awaitingPicture: true })), true);
    assert.equal(isLoaderUp(playing()), false);
  });

  it("stays for a paused or ended video without a picture", () => {
    assert.equal(
      isLoaderUp(playing({ awaitingPicture: true, paused: true })),
      false,
    );
    assert.equal(
      isLoaderUp(
        playing({ awaitingPicture: true, ended: true, playing: false }),
      ),
      false,
    );
  });
});
