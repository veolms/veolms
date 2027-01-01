/// <reference types="node" />
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import type { VideoSource } from "../../../core/types";
import { MediaElementEngineBase } from "../MediaElementEngineBase";

class MockMedia extends EventTarget {
  paused = false;
  readyState = 4;
  currentTime = 12;
  duration = 300;
  volume = 1;
  muted = false;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  error = null;
  ended = false;
  seeking = false;
  currentSrc = "https://cdn.example/video.mpd";
  buffered = { length: 1, start: () => 0, end: () => 60 };
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  videoWidth = 1920;
  videoHeight = 1080;

  fire(type: string) {
    this.dispatchEvent(new Event(type));
  }
}

class HarnessEngine extends MediaElementEngineBase {
  readonly name = "shaka" as const;

  async load(source: VideoSource): Promise<void> {
    this.startLoading(source);
    const media = this.mediaElement as unknown as MockMedia;
    // Simulate MSE / media.load() resetting playbackRate to 1 mid-load.
    media.playbackRate = 1;
    media.fire("ratechange");
    media.fire("loadedmetadata");
    this.finishLoading(source);
  }

  async unload(): Promise<void> {
    this.startUnloading();
    const media = this.mediaElement as unknown as MockMedia;
    media.playbackRate = 1;
    media.fire("ratechange");
    this.finishUnloading();
  }

  swapTo(standby: MockMedia): void {
    this.replaceMediaElement(
      standby as unknown as HTMLMediaElement,
      this.mediaElement,
    );
  }

  triggerHold(holding: boolean): void {
    this.setBufferingHold(holding);
  }

  wrapInternalTransition(fn: () => void): void {
    const end = this.beginPreservingPlaybackRate();
    try {
      fn();
    } finally {
      end();
    }
  }
}

const SOURCE: VideoSource = {
  src: "https://cdn.example/video.mpd",
  type: "dash",
};

let engine: HarnessEngine;
let video: MockMedia;

beforeEach(async () => {
  (globalThis as { HTMLMediaElement?: unknown }).HTMLMediaElement ??= {
    HAVE_FUTURE_DATA: 3,
  };
  engine = new HarnessEngine();
  video = new MockMedia();
  await engine.attach(video as unknown as HTMLMediaElement);
});

afterEach(async () => {
  await engine.destroy().catch(() => undefined);
});

describe("playbackRate single source of truth", () => {
  it("preserves desired playbackRate across loads, metadata reloads, and unloads", async () => {
    const emittedRates: number[] = [];
    engine.on("ratechange", ({ playbackRate }) =>
      emittedRates.push(playbackRate),
    );

    engine.setPlaybackRate(1.5);
    assert.equal(video.playbackRate, 1.5);
    assert.equal(video.defaultPlaybackRate, 1.5);
    assert.equal(engine.getSnapshot().playbackRate, 1.5);

    await engine.load(SOURCE);
    assert.equal(video.playbackRate, 1.5);
    assert.equal(video.defaultPlaybackRate, 1.5);
    assert.equal(engine.getSnapshot().playbackRate, 1.5);

    await engine.unload();
    assert.equal(video.playbackRate, 1.5);
    assert.equal(engine.getSnapshot().playbackRate, 1.5);
    assert.deepEqual(emittedRates, [1.5]);
  });

  it("preserves desired playbackRate across standby element swaps", () => {
    engine.setPlaybackRate(1.75);
    const standby = new MockMedia();
    standby.playbackRate = 1;
    standby.defaultPlaybackRate = 1;

    engine.swapTo(standby);
    assert.equal(standby.playbackRate, 1.75);
    assert.equal(standby.defaultPlaybackRate, 1.75);
    assert.equal(engine.getSnapshot().playbackRate, 1.75);
  });

  it("ignores transient resets inside beginPreservingPlaybackRate transitions", async () => {
    await engine.load(SOURCE);
    engine.setPlaybackRate(2);
    const emitted: number[] = [];
    engine.on("ratechange", ({ playbackRate }) => emitted.push(playbackRate));

    engine.wrapInternalTransition(() => {
      video.playbackRate = 1;
      video.fire("ratechange");
    });

    assert.equal(video.playbackRate, 2);
    assert.equal(video.defaultPlaybackRate, 2);
    assert.equal(engine.getSnapshot().playbackRate, 2);
    assert.deepEqual(emitted, []);
  });

  it("restores desired playbackRate when exiting a buffering hold", async () => {
    await engine.load(SOURCE);
    engine.setPlaybackRate(1.5);
    engine.triggerHold(true);
    video.playbackRate = 0;
    video.fire("ratechange");
    assert.equal(engine.getSnapshot().playbackRate, 1.5);

    // Simulate Shaka releasing hold back to 1 instead of 1.5.
    video.playbackRate = 1;
    engine.triggerHold(false);
    assert.equal(video.playbackRate, 1.5);
    assert.equal(engine.getSnapshot().playbackRate, 1.5);
  });

  it("still reports genuine external rate changes during ready playback", async () => {
    await engine.load(SOURCE);
    engine.setPlaybackRate(1.5);
    const emitted: number[] = [];
    engine.on("ratechange", ({ playbackRate }) => emitted.push(playbackRate));

    video.playbackRate = 1;
    video.fire("ratechange");
    assert.deepEqual(emitted, [1]);
    assert.equal(engine.getSnapshot().playbackRate, 1);
  });

  it("keeps a speed set on the element itself through a buffering hold and a swap", async () => {
    await engine.load(SOURCE);
    video.playbackRate = 2; // a speed extension
    video.fire("ratechange");

    engine.triggerHold(true);
    video.playbackRate = 0;
    video.fire("ratechange");
    video.playbackRate = 1;
    engine.triggerHold(false);
    assert.equal(video.playbackRate, 2);

    const standby = new MockMedia();
    engine.swapTo(standby);
    assert.equal(standby.playbackRate, 2);
    assert.equal(engine.getSnapshot().playbackRate, 2);
  });
});
