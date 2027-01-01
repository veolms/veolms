/// <reference types="node" />
/**
 * Safari from WebKit 624 on (2026) sends no `progress` event for a streamed
 * (MSE) video, as the spec allows. The engine read what is buffered on that
 * event alone, so the timeline drew no buffered part on Mac and iPhone
 * Safari. These tests play a video that never sends it.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";

import { MediaElementEngineBase } from "../MediaElementEngineBase";

/** The bits of a `<video>` the engine reads, settable by the test. */
class StandInVideo extends EventTarget {
  paused = false;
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
  ranges: [number, number][] = [];
  get buffered() {
    const ranges = this.ranges;
    return {
      length: ranges.length,
      start: (index: number) => ranges[index]![0],
      end: (index: number) => ranges[index]![1],
    };
  }
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  videoWidth = 1920;
  videoHeight = 1080;
  fire(type: string) {
    this.dispatchEvent(new Event(type));
  }
}

class TestEngine extends MediaElementEngineBase {
  readonly name = "native" as const;
  async load() {}
  async unload() {}
  /** What the Shaka engine does when a segment is in. */
  segmentIn() {
    this.syncRanges();
  }
}

let engine: TestEngine;
let video: StandInVideo;

beforeEach(async () => {
  (globalThis as { HTMLMediaElement?: unknown }).HTMLMediaElement ??= {
    HAVE_FUTURE_DATA: 3,
  };
  engine = new TestEngine();
  video = new StandInVideo();
  await engine.attach(video as unknown as HTMLMediaElement);
});

afterEach(async () => {
  await engine.destroy().catch(() => undefined);
});

const buffered = () => engine.getSnapshot().buffered;

it("what is buffered follows the playing video without `progress`", () => {
  video.ranges = [[0, 12]];
  video.currentTime = 1;
  video.fire("timeupdate");
  assert.deepEqual(buffered(), [{ start: 0, end: 12 }]);

  video.ranges = [[0, 30]];
  video.currentTime = 2;
  video.fire("timeupdate");
  assert.deepEqual(buffered(), [{ start: 0, end: 30 }]);
});

it("a seek shows what is buffered at the new place", () => {
  video.ranges = [
    [0, 30],
    [300, 306],
  ];
  video.currentTime = 300;
  video.fire("seeked");
  assert.deepEqual(buffered(), [
    { start: 0, end: 30 },
    { start: 300, end: 306 },
  ]);
});

it("a paused video that loads on grows its buffered part", () => {
  video.paused = true;
  video.ranges = [[0, 20]];
  engine.segmentIn();
  assert.deepEqual(buffered(), [{ start: 0, end: 20 }]);
});

it("nothing is told twice when a segment leaves the ranges as they were", () => {
  video.ranges = [[0, 20]];
  engine.segmentIn();
  let told = 0;
  const stop = engine.on("snapshotchange", () => {
    told += 1;
  });
  const after = told;
  engine.segmentIn();
  video.fire("progress");
  assert.equal(told, after);
  stop();
});
