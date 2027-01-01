/// <reference types="node" />
/**
 * A newly loaded video has no picture until its first frame is drawn. On a
 * slow computer that took 3 to 5 s after the video counted as playing, with
 * a black picture and no loader (27 of 29 lesson starts, December 2026).
 * These tests play the order of events on a stand-in `<video>`.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import type { VideoSource } from "../../../core/types";
import { MediaElementEngineBase } from "../MediaElementEngineBase";

class StandInVideo extends EventTarget {
  paused = true;
  readyState = 0;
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
  videoWidth = 1920;
  videoHeight = 1080;
  /** The frame callbacks asked for and not yet run or cancelled. */
  frameRequests = new Map<number, () => void>();
  #handle = 0;
  requestVideoFrameCallback(callback: () => void): number {
    this.frameRequests.set(++this.#handle, callback);
    return this.#handle;
  }
  cancelVideoFrameCallback(handle: number): void {
    this.frameRequests.delete(handle);
  }
  /** The browser draws a frame of this element. */
  drawFrame(): void {
    const requests = [...this.frameRequests.values()];
    this.frameRequests.clear();
    for (const request of requests) request();
  }
  fire(type: string) {
    this.dispatchEvent(new Event(type));
  }
  /** Play is asked for and the browser agrees; nothing is drawn yet. */
  startPlay(): void {
    this.paused = false;
    this.fire("play");
  }
  /** A quarter of a second passes and the playhead moves on with it. */
  advance(): void {
    now += 250;
    this.currentTime += 0.25;
    this.fire("timeupdate");
  }
  /** The playhead runs on for `seconds`, with no frame reported. */
  run(seconds: number): void {
    for (let i = 0; i < seconds * 4; i += 1) this.advance();
  }
}

/** A browser without `requestVideoFrameCallback`. */
class OldBrowserVideo extends StandInVideo {
  constructor() {
    super();
    Object.assign(this, {
      requestVideoFrameCallback: undefined,
      cancelVideoFrameCallback: undefined,
    });
  }
}

class TestEngine extends MediaElementEngineBase {
  readonly name = "native" as const;
  async load() {}
  async unload() {
    this.startUnloading();
    this.finishUnloading();
  }
  begin(source: VideoSource): void {
    this.startLoading(source);
  }
  finish(source: VideoSource): void {
    this.finishLoading(source);
  }
  swapTo(standby: StandInVideo): void {
    this.replaceMediaElement(
      standby as unknown as HTMLMediaElement,
      this.mediaElement,
    );
  }
}

const SOURCE: VideoSource = { src: "https://cdn.example/a.mpd", type: "dash" };

let engine: TestEngine;
let video: StandInVideo;
let now = 0;
const page = globalThis as {
  document?: { hidden?: boolean; pictureInPictureElement?: unknown };
};

async function attach(media: StandInVideo): Promise<void> {
  (globalThis as { HTMLMediaElement?: unknown }).HTMLMediaElement ??= {
    HAVE_FUTURE_DATA: 3,
  };
  engine = new TestEngine();
  video = media;
  await engine.attach(video as unknown as HTMLMediaElement);
}

/** Loads SOURCE up to the point where it could play: metadata in, ready. */
function load(media: StandInVideo = video): void {
  engine.begin(SOURCE);
  media.fire("loadedmetadata");
  engine.finish(SOURCE);
}

const awaiting = () => engine.getSnapshot().awaitingPicture;
const playing = () => engine.getSnapshot().playing;

beforeEach(() => {
  now = 0;
  mock.method(performance, "now", () => now);
  return attach(new StandInVideo());
});
afterEach(async () => {
  await engine.destroy().catch(() => undefined);
  mock.restoreAll();
  delete page.document;
});

describe("the picture of a newly loaded video", () => {
  it("is awaited from the start of the load", () => {
    assert.equal(awaiting(), false);
    engine.begin(SOURCE);
    assert.equal(awaiting(), true);
  });

  it("is still awaited when the video counts as playing but nothing is drawn", () => {
    load();
    video.startPlay();
    video.fire("playing");
    assert.equal(awaiting(), true);
  });

  it("is there once a frame is drawn", () => {
    load();
    video.startPlay();
    video.drawFrame();
    assert.equal(awaiting(), false);
  });

  it("is there for a paused video once its first frame is drawn", () => {
    load();
    video.drawFrame();
    assert.equal(awaiting(), false);
  });

  it("is awaited again when the video is loaded again in place", () => {
    load();
    video.startPlay();
    video.drawFrame();
    engine.begin(SOURCE);
    assert.equal(awaiting(), true);
  });

  it("is awaited again when the element is emptied under a loaded video", () => {
    load();
    video.startPlay();
    video.fire("playing");
    video.drawFrame();
    // The streaming engine rebuilds its media source after a decoder fault.
    video.fire("emptied");
    assert.equal(awaiting(), true);
    assert.equal(playing(), false);
    video.drawFrame();
    assert.equal(awaiting(), false);
  });

  it("does not take a frame of the video being left for the new one", () => {
    load();
    video.startPlay();
    video.drawFrame();
    engine.begin(SOURCE);
    // A last frame of the old video, then the element is emptied for the new.
    video.drawFrame();
    video.fire("emptied");
    assert.equal(awaiting(), true);
  });

  it("is not awaited for an emptied element with no video", async () => {
    load();
    await engine.unload();
    video.fire("emptied");
    assert.equal(awaiting(), false);
    assert.equal(video.frameRequests.size, 0);
  });
});

describe("a video whose frames are never reported", () => {
  // A clock that runs is no picture: 0.05 s of it used to end the wait,
  // and the start was black without a loader after all.
  it("is still awaited when the playhead moves and no frame comes", () => {
    load();
    video.startPlay();
    video.fire("playing");
    video.advance();
    assert.equal(awaiting(), true);
    // Black for 3 to 5 s was measured on a two-core computer.
    video.run(5);
    assert.equal(awaiting(), true);
  });

  it("has its picture after 6 s of a moving playhead, so the loader never stays for good", () => {
    load();
    video.startPlay();
    video.fire("playing");
    video.run(6.25);
    assert.equal(awaiting(), false);
  });

  it("counts those 6 s from the load, not from a video played before", () => {
    load();
    video.startPlay();
    video.fire("playing");
    video.run(10);
    engine.begin(SOURCE);
    video.fire("emptied");
    video.advance();
    video.advance();
    assert.equal(awaiting(), true);
  });

  for (const [where, set] of [
    ["the page is hidden", () => (page.document = { hidden: true })],
    [
      "it plays in its own small window",
      () => (page.document = { pictureInPictureElement: video }),
    ],
    [
      "it plays on another screen",
      () => Object.assign(video, { remote: { state: "connected" } }),
    ],
  ] as const) {
    it(`has its picture as soon as the playhead moves when ${where}`, () => {
      load();
      set();
      video.startPlay();
      video.fire("playing");
      video.advance();
      assert.equal(awaiting(), false);
    });
  }

  it("has its picture as soon as the playhead moves when it is sound only and `playing` never came", () => {
    video.videoWidth = 0;
    load();
    video.startPlay();
    video.advance();
    assert.equal(awaiting(), false);
  });

  it("has its picture at `playing` when it is sound only", () => {
    video.videoWidth = 0;
    load();
    video.startPlay();
    assert.equal(awaiting(), true);
    video.fire("playing");
    assert.equal(awaiting(), false);
  });

  it("has its picture at `playing` in a browser without frame callbacks", async () => {
    await engine.destroy();
    await attach(new OldBrowserVideo());
    load();
    video.startPlay();
    assert.equal(awaiting(), true);
    video.fire("playing");
    assert.equal(awaiting(), false);
  });

  it("is not taken as moving on by a paused or seeking playhead", () => {
    load();
    video.advance();
    assert.equal(awaiting(), true);
    video.startPlay();
    video.seeking = true;
    video.advance();
    assert.equal(awaiting(), true);
  });
});

describe("a load that switches to a prepared element", () => {
  it("has its picture at once: the prepared element shows its frame", () => {
    engine.begin(SOURCE);
    const prepared = new StandInVideo();
    prepared.readyState = 4;
    engine.swapTo(prepared);
    assert.equal(awaiting(), false);
    assert.equal(prepared.frameRequests.size, 0);
  });

  it("awaits the picture of a prepared element that has none yet", () => {
    engine.begin(SOURCE);
    const prepared = new StandInVideo();
    prepared.readyState = 1;
    engine.swapTo(prepared);
    assert.equal(awaiting(), true);
    prepared.drawFrame();
    assert.equal(awaiting(), false);
  });

  it("does not count a frame of the element that became the standby", () => {
    engine.begin(SOURCE);
    const prepared = new StandInVideo();
    prepared.readyState = 1;
    const left = video;
    engine.swapTo(prepared);
    assert.equal(left.frameRequests.size, 0);
    left.drawFrame();
    assert.equal(awaiting(), true);
  });
});

describe("`playing`", () => {
  it("is not said for a video that is merely not paused", () => {
    engine.begin(SOURCE);
    video.startPlay();
    video.fire("loadedmetadata");
    engine.finish(SOURCE);
    assert.equal(playing(), false);
  });

  it("is said when the `playing` event comes", () => {
    load();
    video.startPlay();
    video.fire("playing");
    assert.equal(playing(), true);
  });

  it("is not said for a seek that lands a hair later", () => {
    load();
    video.startPlay();
    video.currentTime += 0.02;
    video.fire("timeupdate");
    assert.equal(playing(), false);
  });

  it("is said at 0.25x, where one step is under a tenth of a second", () => {
    load();
    video.startPlay();
    for (let i = 0; i < 3; i += 1) {
      video.currentTime += 0.0625;
      video.fire("timeupdate");
    }
    assert.equal(playing(), true);
  });

  it("is said, once, when the playhead moves on without that event", () => {
    load();
    video.startPlay();
    let said = 0;
    engine.on("playing", () => (said += 1));
    video.advance();
    video.advance();
    assert.equal(playing(), true);
    assert.equal(said, 1);
  });

  it("stays through a full reading of the element while the video plays", () => {
    load();
    video.startPlay();
    video.fire("playing");
    video.fire("loadedmetadata");
    assert.equal(playing(), true);
  });

  it("does not outlive the video: a new load starts as not playing", () => {
    load();
    video.startPlay();
    video.fire("playing");
    engine.begin(SOURCE);
    assert.equal(playing(), false);
  });
});

describe("nothing is left waiting", () => {
  it("after the element is taken away", async () => {
    load();
    assert.equal(video.frameRequests.size, 1);
    await engine.detach();
    assert.equal(video.frameRequests.size, 0);
  });

  it("after the video is unloaded", async () => {
    load();
    await engine.unload();
    assert.equal(video.frameRequests.size, 0);
  });

  it("after the engine is destroyed", async () => {
    load();
    await engine.destroy();
    assert.equal(video.frameRequests.size, 0);
  });

  it("never more than one frame is asked for", () => {
    load();
    video.fire("emptied");
    engine.begin(SOURCE);
    assert.equal(video.frameRequests.size, 1);
  });
});
