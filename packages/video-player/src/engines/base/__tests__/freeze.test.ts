/// <reference types="node" />
/**
 * The engine watches a playing video for a playhead that stands still and
 * says so in its snapshot (`frozen`). These tests run its clock by hand.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import type { VideoSource } from "../../../core/types";
import { MediaElementEngineBase } from "../MediaElementEngineBase";

class StandInVideo extends EventTarget {
  paused = true;
  readyState = 4;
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
  buffered = { length: 1, start: () => 0, end: () => 120 };
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  videoWidth = 1920;
  videoHeight = 1080;
  clientWidth = 1280;
  clientHeight = 720;
  parentNode = null;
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

const SOURCE: VideoSource = { src: "https://cdn.example/a.mpd", type: "dash" };

let engine: TestEngine;
let video: StandInVideo;
let now = 0;
const page = globalThis as { document?: { hidden: boolean } };

/** Lets `ms` pass; the playhead runs at `speed` all the while. */
function pass(ms: number, speed: number): void {
  for (let left = ms; left > 0; left -= 50) {
    now += 50;
    video.currentTime += 0.05 * speed;
    mock.timers.tick(50);
  }
}

async function start(source: VideoSource = SOURCE): Promise<void> {
  await engine.load(source);
  video.paused = false;
  video.fire("play");
  video.fire("playing");
}

const frozen = () => engine.getSnapshot().frozen;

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
  mock.restoreAll();
  mock.timers.reset();
  delete page.document;
});

describe("a playing video", () => {
  it("is not frozen while its playhead moves, at any speed", async () => {
    await start();
    for (const speed of [1, 0.25, 2]) {
      pass(5_000, speed);
      assert.equal(frozen(), false, `${speed}x`);
    }
  });

  it("is frozen when its playhead has stood for half a second, with no `waiting`", async () => {
    await start();
    pass(2_000, 1);
    pass(400, 0);
    assert.equal(frozen(), false);
    pass(400, 0);
    assert.equal(frozen(), true);
  });

  it("is no longer frozen once it moves again", async () => {
    await start();
    pass(2_000, 0);
    assert.equal(frozen(), true);
    pass(300, 1);
    assert.equal(frozen(), false);
  });

  it("is no longer frozen at the first `timeupdate` that moves, before the next look", async () => {
    await start();
    pass(2_000, 0);
    assert.equal(frozen(), true);
    video.currentTime += 0.05;
    video.fire("timeupdate");
    assert.equal(frozen(), false);
  });

  it("tells the page only when that changes, not at every look", async () => {
    await start();
    let told = 0;
    engine.on("snapshotchange", () => (told += 1));
    pass(5_000, 0);
    assert.equal(told, 1);
  });
});

describe("a video is not frozen", () => {
  it("when it is paused, and nothing looks at it any more", async () => {
    await start();
    pass(2_000, 0);
    assert.equal(frozen(), true);
    video.paused = true;
    video.fire("pause");
    assert.equal(frozen(), false);
    pass(5_000, 0);
    assert.equal(frozen(), false);
  });

  it("when it has ended", async () => {
    await start();
    pass(2_000, 0);
    video.ended = true;
    video.paused = true;
    video.fire("ended");
    assert.equal(frozen(), false);
  });

  it("during a seek", async () => {
    await start();
    pass(1_000, 1);
    video.seeking = true;
    video.fire("seeking");
    pass(3_000, 0);
    assert.equal(frozen(), false);
  });

  it("while the page is hidden, nor in the moment it comes back", async () => {
    await start();
    page.document = { hidden: true };
    pass(5_000, 0);
    assert.equal(frozen(), false);
    page.document.hidden = false;
    pass(300, 1);
    assert.equal(frozen(), false);
  });

  it("when it is sound only", async () => {
    video.videoWidth = 0;
    await start();
    pass(3_000, 0);
    assert.equal(frozen(), false);
  });

  it("for 5 s after the picture changes size (full screen, a turned phone)", async () => {
    await start();
    pass(1_000, 1);
    video.clientWidth = 1920;
    video.clientHeight = 1080;
    pass(4_000, 0);
    assert.equal(frozen(), false);
    pass(2_000, 0);
    assert.equal(frozen(), true);
  });

  // The `ended` event can come late; the end screen is next, not a loader.
  it("in the last half second of the video", async () => {
    await start();
    video.currentTime = video.duration - 0.4;
    pass(3_000, 0);
    assert.equal(frozen(), false);
  });

  it("but is just before that", async () => {
    await start();
    video.currentTime = video.duration - 0.6;
    pass(3_000, 0);
    assert.equal(frozen(), true);
  });

  it("when the page has turned this off for the video", async () => {
    await start({ ...SOURCE, streaming: { loaderOnFreeze: false } });
    pass(3_000, 0);
    assert.equal(frozen(), false);
  });

  it("once a new video is loading in its place", async () => {
    await start();
    pass(2_000, 0);
    assert.equal(frozen(), true);
    void engine.load(SOURCE);
    assert.equal(frozen(), false);
  });
});

describe("nothing is left running", () => {
  for (const [name, stop] of [
    ["unload", () => engine.unload()],
    ["detach", () => engine.detach()],
    ["destroy", () => engine.destroy()],
  ] as const) {
    it(`after ${name}`, async () => {
      await start();
      pass(2_000, 0);
      await stop();
      let told = 0;
      if (name !== "destroy") engine.on("snapshotchange", () => (told += 1));
      pass(5_000, 0);
      assert.equal(told, 0);
      assert.equal(engine.getSnapshot().frozen, false);
    });
  }
});
