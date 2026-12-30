/// <reference types="node" />
/**
 * A browser may refuse to start a video by itself, with sound, until the
 * person has pressed something (`NotAllowedError`). The player swallowed
 * that and sat paused at 0:00 with no word. The engine now reports it, so
 * the player can ask for the tap it needs.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";

import type { VideoSource } from "../../../core/types";
import { MediaElementEngineBase } from "../MediaElementEngineBase";

/** The bits of a `<video>` the engine reads; `answer` is what play() does. */
class StandInVideo extends EventTarget {
  paused = true;
  readyState = 4;
  currentTime = 0;
  duration = 600;
  volume = 1;
  muted = false;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  error = null;
  ended = false;
  seeking = false;
  currentSrc = "";
  buffered = { length: 1, start: () => 0, end: () => 120 };
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  answer: () => Promise<void> = async () => {
    this.paused = false;
    this.dispatchEvent(new Event("play"));
  };
  play() {
    return this.answer();
  }
  pause() {
    this.paused = true;
  }
}

class TestEngine extends MediaElementEngineBase {
  readonly name = "native" as const;
  async load(source: VideoSource) {
    this.beginOperation();
    this.startLoading(source);
    this.finishLoading(source);
  }
  async unload() {}
}

const refuseWith = (name: string) => async () => {
  throw new DOMException("refused", name);
};
const source: VideoSource = { src: "https://cdn.test/lesson.mp4" };

let engine: TestEngine;
let video: StandInVideo;

beforeEach(async () => {
  (globalThis as { HTMLMediaElement?: unknown }).HTMLMediaElement ??= {
    HAVE_FUTURE_DATA: 3,
  };
  engine = new TestEngine();
  video = new StandInVideo();
  await engine.attach(video as unknown as HTMLMediaElement);
  await engine.load(source);
});

afterEach(async () => {
  await engine.destroy().catch(() => undefined);
});

async function playRefused() {
  video.answer = refuseWith("NotAllowedError");
  await assert.rejects(engine.play());
  assert.equal(engine.getSnapshot().playBlocked, true);
}

it("a play the browser refuses is reported, and is not an error", async () => {
  await playRefused();
  assert.equal(engine.getSnapshot().error, null);
});

it("a play cut short by a new source is not a refusal", async () => {
  video.answer = refuseWith("AbortError");
  await assert.rejects(engine.play());
  assert.equal(engine.getSnapshot().playBlocked, false);
});

it("the report goes once the video plays", async () => {
  await playRefused();
  video.dispatchEvent(new Event("play"));
  assert.equal(engine.getSnapshot().playBlocked, false);
});

it("the report goes with a new load", async () => {
  await playRefused();
  await engine.load({ src: "https://cdn.test/next.mp4" });
  assert.equal(engine.getSnapshot().playBlocked, false);
});

it("a refusal that arrives after a new load began is not the new video's", async () => {
  let refuse = () => {};
  video.answer = () =>
    new Promise((_, reject) => {
      refuse = () => reject(new DOMException("refused", "NotAllowedError"));
    });
  const played = assert.rejects(engine.play());
  await engine.load({ src: "https://cdn.test/next.mp4" });
  refuse();
  await played;
  assert.equal(engine.getSnapshot().playBlocked, false);
});

it("the report goes when the video is paused on purpose", async () => {
  await playRefused();
  engine.pause();
  assert.equal(engine.getSnapshot().playBlocked, false);
});

it("the report goes when the timeline is dragged to the end", async () => {
  await playRefused();
  video.dispatchEvent(new Event("ended"));
  assert.equal(engine.getSnapshot().playBlocked, false);
});
