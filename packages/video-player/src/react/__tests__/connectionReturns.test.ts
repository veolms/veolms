/// <reference types="node" />
/**
 * The connection is back after its card was shown: the lesson is loaded
 * again by itself. It plays on when it was playing, or
 * was asked to, and stays paused otherwise. The element is paused by a new
 * load, as a real one is.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";

import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
} from "../../engines/shaka/__tests__/fakePlayback";
import { ShakaVideoEngine } from "../../engines/shaka/ShakaVideoEngine";
import { PlayerController } from "../PlayerController";

const lesson = (n: number) => ({
  source: { id: `lesson-${n}`, src: `https://x.test/${n}.mpd`, startTime: 40 },
});

/** An element that is paused until told to play, and by every new load. */
class Media extends FakeMedia {
  /** The browser wants a tap first. */
  refuses = false;
  override async play(): Promise<void> {
    if (this.refuses) throw new DOMException("No tap", "NotAllowedError");
    this.paused = false;
    this.dispatchEvent(new Event("play"));
  }
  override pause(): void {
    if (this.paused) return;
    this.paused = true;
    setImmediate(() => this.dispatchEvent(new Event("pause")));
  }
}

describe("a lesson whose connection returns", () => {
  const realWindow = { ...window };
  let close = async () => {};
  afterEach(async () => {
    mock.timers.reset();
    Object.assign(window, realWindow);
    await close();
  });

  async function pass(ms: number): Promise<void> {
    for (let gone = 0; gone < ms; gone += 100) {
      mock.timers.tick(100);
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  async function opened({ autoPlay = true, line = true } = {}) {
    installFakeElementClasses();
    const page = Object.assign(new EventTarget(), {
      visibilityState: "visible",
    });
    Object.assign(globalThis, { document: page });
    mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
    Object.assign(window, {
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    });
    const shaka = createFakeShaka();
    const net = { line };
    const starts: number[] = [];
    const media = new Media();
    const lineFailure = {
      category: 1,
      severity: 2,
      code: 1002,
      data: ["https://x.test/seg.m4s"],
    };
    const players = shaka.players;
    shaka.hooks.load = async (player) => {
      // The browser's own rule: a new source pauses and empties the element.
      Object.assign(media, {
        paused: true,
        currentTime: 0,
        duration: Number.NaN,
        readyState: 0,
      });
      if (!net.line) throw lineFailure;
      Object.assign(player, { retryStreaming: () => false });
    };
    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const controller = new PlayerController(engine);
    controller.activate();
    close = () => controller.destroy();
    // Where each load starts, as the engine is told.
    const load = engine.load.bind(engine);
    engine.load = async (source, options) => {
      const start = options?.startTime ?? source.startTime ?? 0;
      starts.push(start);
      await load(source, options);
      Object.assign(media, { currentTime: start, duration: 600 });
      media.dispatchEvent(new Event("timeupdate"));
    };
    void controller.attachMedia(media.asVideo());
    void controller.load({ ...lesson(1), autoPlay }).catch(() => undefined);
    await pass(line ? 500 : 60_000);
    const test = {
      controller,
      media,
      starts,
      net,
      page,
      error: () => controller.getSnapshot().media.error,
      /** The lesson stands at `time`. */
      async at(time: number) {
        media.currentTime = time;
        media.dispatchEvent(new Event("timeupdate"));
        await pass(100);
      },
      /** A piece of the video fails for good: the card over a video that was
       * told to play. */
      async cut() {
        net.line = false;
        players.at(-1)?.listeners.get("error")?.({ detail: lineFailure });
        await pass(200);
        assert.equal(test.error()?.category, "NETWORK");
      },
      /** Shaka's load is cut off, so the engine loads anew, with no line. */
      async cutOff() {
        net.line = false;
        players.at(-1)?.listeners.get("error")?.({
          detail: { category: 7, severity: 2, code: 7000, data: [] },
        });
        await pass(60_000);
        assert.equal(test.error()?.category, "NETWORK");
        assert.equal(media.paused, true);
      },
      show(state: "hidden" | "visible") {
        page.visibilityState = state;
        page.dispatchEvent(new Event("visibilitychange"));
      },
      async lineBack() {
        net.line = true;
        window.dispatchEvent(new Event("online"));
        page.dispatchEvent(new Event("visibilitychange"));
        await pass(500);
        assert.equal(test.error(), null);
      },
    };
    return test;
  }

  it("plays on from where it was", async () => {
    const test = await opened();
    await test.at(120);
    await test.cut();
    await test.lineBack();
    assert.deepEqual(test.starts, [40, 120], "not loaded once from there");
    assert.equal(test.media.paused, false, "it stands paused");
  });

  it("plays on from there when the engine's own reload had met the lost line", async () => {
    const test = await opened();
    await test.at(120);
    await test.cutOff();
    await test.lineBack();
    assert.equal(test.starts.at(-1), 120);
    assert.equal(test.media.paused, false);
  });

  it("starts where it was to start when its first load met no line", async () => {
    const test = await opened({ line: false });
    assert.equal(test.error()?.category, "NETWORK");
    await test.lineBack();
    assert.equal(test.starts.at(-1), 40);
    assert.equal(test.media.paused, false);
  });

  it("keeps the wish and the place over retries that fail too", async () => {
    const test = await opened();
    await test.at(120);
    await test.cut();
    for (let tries = 0; tries < 2; tries += 1) {
      window.dispatchEvent(new Event("online"));
      await pass(60_000);
      assert.equal(test.error()?.category, "NETWORK");
    }
    await test.lineBack();
    assert.equal(test.starts.at(-1), 120);
    assert.equal(test.media.paused, false);
  });

  it("plays on in a hidden tab, where a lesson plays too", async () => {
    const test = await opened();
    test.page.visibilityState = "hidden";
    await test.cut();
    await test.lineBack();
    assert.equal(test.media.paused, false);
  });

  it("ends in Tap to play when the browser wants a tap", async () => {
    const test = await opened();
    await test.cut();
    test.media.refuses = true;
    await test.lineBack();
    assert.equal(test.controller.getSnapshot().media.playBlocked, true);
  });

  it("starts at 0:00 when it was dragged back to there", async () => {
    const test = await opened();
    await test.at(120);
    await test.at(0);
    await test.cut();
    window.dispatchEvent(new Event("online"));
    await pass(60_000);
    await test.lineBack();
    assert.equal(test.starts.at(-1), 0);
  });

  it("starts the next lesson at its own place when its load met no line", async () => {
    const test = await opened();
    await test.at(120);
    test.net.line = false;
    void test.controller
      .load({ ...lesson(2), autoPlay: true })
      .catch(() => undefined);
    // Said late of the lesson being left.
    test.media.dispatchEvent(new Event("timeupdate"));
    await pass(60_000);
    await test.lineBack();
    assert.equal(test.starts.at(-1), 40);
  });

  for (const place of [0, 300]) {
    it(`starts at ${place} s when the learner went there under the card`, async () => {
      const test = await opened();
      await test.at(120);
      await test.cut();
      test.controller.seekTo(place);
      await test.lineBack();
      assert.equal(test.starts.at(-1), place);
    });

    it(`starts at ${place} s when the learner went there after a failed load`, async () => {
      const test = await opened();
      await test.at(120);
      await test.cutOff();
      test.controller.seekTo(place);
      await test.lineBack();
      assert.equal(test.starts.at(-1), place);
    });
  }

  it("starts where the learner went while a load that failed was still trying", async () => {
    const test = await opened();
    await test.at(120);
    await test.cut();
    window.dispatchEvent(new Event("online"));
    test.controller.seekTo(300);
    await pass(60_000);
    await test.lineBack();
    assert.equal(test.starts.at(-1), 300);
  });

  it("counts a skip after a failed load from the lesson's place", async () => {
    const test = await opened();
    await test.at(120);
    await test.cutOff();
    assert.equal(test.controller.seekBy(10), 10);
    await test.lineBack();
    assert.equal(test.starts.at(-1), 130);
  });

  it("counts a skip from the lesson's own start when its first load failed", async () => {
    const test = await opened({ line: false });
    test.controller.seekBy(10);
    await test.lineBack();
    assert.equal(test.starts.at(-1), 50);
  });

  it("keeps the place in a live stream, which has no length", async () => {
    const test = await opened();
    test.media.duration = Infinity;
    await test.at(5000);
    await test.cut();
    await test.lineBack();
    assert.equal(test.starts.at(-1), 5000);
  });

  it("plays by Try again after the page was hidden under the card", async () => {
    const test = await opened();
    await test.cut();
    test.show("hidden");
    test.show("visible");
    test.net.line = true;
    await test.controller.play();
    assert.equal(test.media.paused, false);
  });

  describe("stays paused", () => {
    for (const line of [true, false]) {
      it(`opened by its address, ${line ? "loaded" : "not loaded"} and never started`, async () => {
        const test = await opened({ autoPlay: false, line });
        if (line) await test.cut();
        await test.lineBack();
        assert.equal(test.media.paused, true);
      });
    }

    it("page hidden under the card, the line back meanwhile", async () => {
      const test = await opened();
      await test.cut();
      test.show("hidden");
      await test.lineBack();
      assert.equal(test.media.paused, true);
    });

    it("page hidden under the card, the line back before its return", async () => {
      const test = await opened();
      await test.cut();
      test.show("hidden");
      test.net.line = true;
      test.show("visible");
      await pass(500);
      assert.equal(test.error(), null);
      assert.equal(test.media.paused, true);
    });

    it("paused before the failure", async () => {
      const test = await opened();
      test.controller.pause();
      await pass(200);
      await test.cutOff();
      await test.lineBack();
      assert.equal(test.media.paused, true);
    });

    for (const by of ["the player", "the phone's own controls"]) {
      it(`paused under the card by ${by}`, async () => {
        const test = await opened();
        await test.cut();
        if (by === "the player") test.controller.pause();
        else test.media.pause();
        await pass(200);
        await test.lineBack();
        assert.equal(test.media.paused, true);
      });
    }

    it("paused while its first load was still trying", async () => {
      const test = await opened({ line: false });
      test.controller.pause();
      await test.lineBack();
      assert.equal(test.media.paused, true);
    });

    it("when another lesson was opened, not to play", async () => {
      const test = await opened();
      await test.cut();
      void test.controller.load(lesson(2)).catch(() => undefined);
      await pass(60_000);
      await test.lineBack();
      assert.equal(
        test.controller.getSnapshot().media.source?.id,
        lesson(2).source.id,
      );
      assert.equal(test.media.paused, true);
    });

    it("left: nothing is loaded", async () => {
      const test = await opened();
      await test.cut();
      void test.controller.stop();
      await pass(500);
      const loads = test.starts.length;
      await test.lineBack();
      assert.equal(test.starts.length, loads);
      assert.equal(test.media.paused, true);
    });
  });
});
