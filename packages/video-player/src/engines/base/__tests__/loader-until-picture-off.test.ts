/// <reference types="node" />
/**
 * `loaderUntilPicture: false` turns the loader's new rule off: the engine
 * then says `playing` as it did before it, and never that a picture is
 * awaited or stands still.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { isStartPending } from "../../../core/playbackStall";
import type { VideoSource } from "../../../core/types";
import { MediaElementEngineBase } from "../MediaElementEngineBase";

class StandInVideo extends EventTarget {
  paused = true;
  readyState = 1;
  currentTime = 10;
  duration = 600;
  volume = 1;
  muted = false;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  error = null;
  ended = false;
  seeking = false;
  currentSrc = "";
  buffered = { length: 0, start: () => 0, end: () => 0 };
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  videoWidth = 1920;
  videoHeight = 1080;
  frameRequests = 0;
  requestVideoFrameCallback(): number {
    return ++this.frameRequests;
  }
  cancelVideoFrameCallback(): void {}
  fire(type: string) {
    this.dispatchEvent(new Event(type));
  }
}

class TestEngine extends MediaElementEngineBase {
  readonly name = "native" as const;
  async load(source: VideoSource) {
    this.startLoading(source);
    this.finishLoading(source);
  }
  async unload() {
    this.startUnloading();
    this.finishUnloading();
  }
}

const ON: VideoSource = { src: "https://cdn.example/a.mpd", type: "dash" };
const OFF: VideoSource = { ...ON, streaming: { loaderUntilPicture: false } };

let engine: TestEngine;
let video: StandInVideo;
let now = 0;

beforeEach(async () => {
  (globalThis as { HTMLMediaElement?: unknown }).HTMLMediaElement ??= {
    HAVE_FUTURE_DATA: 3,
  };
  now = 0;
  mock.timers.enable({ apis: ["setInterval"] });
  mock.method(performance, "now", () => now);
  engine = new TestEngine();
  video = new StandInVideo();
  await engine.attach(video as unknown as HTMLMediaElement);
});
afterEach(async () => {
  await engine.destroy().catch(() => undefined);
  mock.timers.reset();
  mock.restoreAll();
});

describe("with the loader's new rule off", () => {
  it("no picture is awaited, and no frame asked for", async () => {
    await engine.load(OFF);
    video.paused = false;
    video.fire("play");
    video.fire("emptied");
    assert.equal(engine.getSnapshot().awaitingPicture, false);
    assert.equal(video.frameRequests, 0);
  });

  it("a video that is not paused counts as playing", async () => {
    video.paused = false;
    await engine.load(OFF);
    assert.equal(engine.getSnapshot().playing, true);
    video.fire("emptied");
    assert.equal(engine.getSnapshot().playing, true);
  });

  it("a moving playhead alone sends no `playing`", async () => {
    await engine.load(OFF);
    video.paused = false;
    video.fire("play");
    let said = 0;
    engine.on("playing", () => (said += 1));
    video.currentTime += 1;
    video.fire("timeupdate");
    assert.equal(said, 0);
  });

  it("a video that stands still is not said to", async () => {
    await engine.load(OFF);
    video.paused = false;
    video.fire("playing");
    for (let i = 0; i < 20; i += 1) {
      now += 250;
      mock.timers.tick(250);
    }
    assert.equal(engine.getSnapshot().frozen, false);
  });

  it("a wait from a lesson that had it on ends with the next load", async () => {
    await engine.load(ON);
    assert.equal(engine.getSnapshot().awaitingPicture, true);
    await engine.load(OFF);
    assert.equal(engine.getSnapshot().awaitingPicture, false);
    await engine.load(ON);
    assert.equal(engine.getSnapshot().awaitingPicture, true);
  });

  it("the loader waits for the first data of a play asked for, as it did", async () => {
    video.paused = false;
    await engine.load(OFF);
    assert.equal(isStartPending(engine.getSnapshot(), false), true);
    assert.equal(isStartPending(engine.getSnapshot(), true), false);
    video.buffered = { length: 1, start: () => 0, end: () => 120 };
    video.fire("progress");
    assert.equal(isStartPending(engine.getSnapshot(), false), false);
    // With the rule on the picture is waited for instead.
    video.buffered = { length: 0, start: () => 0, end: () => 0 };
    await engine.load(ON);
    assert.equal(isStartPending(engine.getSnapshot(), false), false);
  });
});
