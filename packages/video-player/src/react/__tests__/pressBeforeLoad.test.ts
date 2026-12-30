/// <reference types="node" />
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import {
  createFakeShaka,
  FakeMedia,
  sleep,
} from "../../engines/shaka/__tests__/fakePlayback";
import { ShakaVideoEngine } from "../../engines/shaka/ShakaVideoEngine";
import { PlayerController } from "../PlayerController";

const lesson = { source: { id: "lesson-1", src: "https://x.test/1.mpd" } };

const nextLesson = { source: { id: "lesson-2", src: "https://x.test/2.mpd" } };

/** As a real video element: a new load takes away what it was told to play. */
class PressedMedia extends FakeMedia {
  isConnected = true;
  #refuse: (() => void) | null = null;
  loaded = false;

  override play(): Promise<void> {
    this.paused = false;
    this.dispatchEvent(new Event("play"));
    if (this.loaded) return Promise.resolve();
    return new Promise((_resolve, reject) => {
      this.#refuse = () => reject(new DOMException("new load", "AbortError"));
    });
  }

  override pause(): void {
    this.paused = true;
  }

  startLoad(): void {
    if (this.#refuse) this.paused = true;
    this.#refuse?.();
    this.#refuse = null;
    this.loaded = true;
  }
}

let started: PlayerController | undefined;

function startPlayer() {
  const shaka = createFakeShaka();
  const engine = new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() });
  const controller = new PlayerController(engine);
  started = controller;
  // As the page does: until then the controller hears nothing of the video.
  controller.activate();
  const media = new PressedMedia();
  engine.on("loadstart", () => media.startLoad());
  const attached = controller.attachMedia(media.asVideo());
  const press = () => void controller.play().catch(() => undefined);
  return { controller, media, attached, press };
}

describe("Play pressed before the lesson has begun to load", () => {
  afterEach(() => started?.destroy());

  it("plays when the lesson's address comes after the press", async () => {
    const { controller, media, attached, press } = startPlayer();
    await attached;
    press();
    await sleep(10);
    await controller.load(lesson);
    await sleep(20);
    assert.equal(media.paused, false, "the press was lost");
  });

  it("plays when the press falls together with the load", async () => {
    const { controller, media, attached, press } = startPlayer();
    await attached;
    const load = controller.load(lesson);
    press();
    await load;
    await sleep(20);
    assert.equal(media.paused, false, "the press was lost");
  });

  it("plays when the press comes before the video element", async () => {
    const { controller, media, press } = startPlayer();
    press();
    await controller.load(lesson);
    await sleep(20);
    assert.equal(media.paused, false, "the press was lost");
  });

  it("stays paused when a pause follows the press", async () => {
    const { controller, media, attached, press } = startPlayer();
    await attached;
    press();
    controller.pause();
    await controller.load(lesson);
    await sleep(20);
    assert.equal(media.paused, true);
  });

  it("plays the next lesson when it is pressed before its address came", async () => {
    const { controller, media, attached, press } = startPlayer();
    await attached;
    await controller.load(lesson);
    await controller.stop();
    press();
    await sleep(10);
    await controller.load(nextLesson);
    await sleep(20);
    assert.equal(media.paused, false, "the press was lost");
  });

  it("does not start the next lesson when a drag ends in between", async () => {
    const { controller, media, attached } = startPlayer();
    await attached;
    await controller.load(lesson);
    await controller.play();
    controller.setScrubbing(true);
    assert.equal(controller.scrubPausing, true, "the drag did not begin");
    await controller.stop();
    controller.setScrubbing(false);
    await controller.load(nextLesson);
    await sleep(20);
    assert.equal(media.paused, true, "the next lesson started by itself");
  });

  it("does not start the next lesson when the pressed one was left", async () => {
    const { controller, media, attached, press } = startPlayer();
    await attached;
    press();
    await controller.stop();
    await controller.load(lesson);
    await sleep(20);
    assert.equal(media.paused, true);
  });
});
