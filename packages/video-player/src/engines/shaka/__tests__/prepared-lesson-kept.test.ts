/// <reference types="node" />
/**
 * A lesson prepared before it is opened is not thrown away for a weaker
 * guess, nor when it is slow: the next lesson's preparation stays when the
 * pointer rests on another one, and a preparation still loading out of sight
 * is taken over as it is. `preparedLessonKept: false` turns both off.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";

import type { VideoSource } from "../../../core/types";
import { PlayerController } from "../../../react/PlayerController";
import { areVideoSourcesLoadEquivalent } from "../../../react/loadRequestEquality";
import {
  getEarlyShakaPreloadSession,
  setEarlyShakaPreloadSessionForTests,
  startEarlyShakaPreload,
} from "../shaka-early-preload";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "./fakePlayback";

installFakeElementClasses();

const OFF = { streaming: { preparedLessonKept: false } };
const lesson = (n: number, more: Partial<VideoSource> = {}): VideoSource => ({
  id: `lesson-${n}`,
  src: `https://x.test/${n}.mpd`,
  ...more,
});

describe("a lesson prepared before it is opened", () => {
  const realWindowTimers = {
    setInterval: window.setInterval,
    clearInterval: window.clearInterval,
    setTimeout: window.setTimeout,
    clearTimeout: window.clearTimeout,
  };
  let close = async () => {};
  let running = false;
  /** Lets the time go by, much faster than it does. */
  async function runClock(): Promise<void> {
    mock.timers.enable({
      apis: ["setTimeout", "setInterval", "Date"],
      now: 1_000_000,
    });
    Object.assign(window, {
      setInterval,
      clearInterval,
      setTimeout,
      clearTimeout,
    });
    running = true;
    while (running) {
      mock.timers.tick(10);
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  afterEach(async () => {
    await close();
    close = async () => {};
    running = false;
    mock.timers.reset();
    Object.assign(window, realWindowTimers);
    setEarlyShakaPreloadSessionForTests(null);
  });

  /** The next lesson prepared, then the pointer rests on lesson 3. */
  async function rested(next: VideoSource, hovered: VideoSource) {
    const shaka = createFakeShaka();
    const runtimeLoader = shaka.runtimeLoader();
    const kept = await startEarlyShakaPreload(next, {
      speculative: true,
      runtimeLoader,
    });
    const guess = await startEarlyShakaPreload(hovered, {
      speculative: true,
      warmLicence: true,
      runtimeLoader,
    });
    return { kept, guess, now: getEarlyShakaPreloadSession() };
  }

  it("the next lesson's stays when the pointer rests on another lesson", async () => {
    const { kept, guess, now } = await rested(lesson(2), lesson(3));
    assert.equal(guess, null, "the guess took the player's place");
    assert.equal(now, kept);
    assert.equal(kept?.consumed, false);
  });

  it("a guess still gives way to a newer guess", async () => {
    const hover = { warmLicence: true, speculative: true };
    const runtimeLoader = createFakeShaka().runtimeLoader();
    const older = await startEarlyShakaPreload(lesson(4), {
      ...hover,
      runtimeLoader,
    });
    const guess = await startEarlyShakaPreload(lesson(5), {
      ...hover,
      runtimeLoader,
    });
    assert.notEqual(guess, null);
    assert.equal(getEarlyShakaPreloadSession(), guess);
    assert.equal(older?.consumed, true);
  });

  it("the next lesson's gives way to a lesson that is opened", async () => {
    const shaka = createFakeShaka();
    const runtimeLoader = shaka.runtimeLoader();
    await startEarlyShakaPreload(lesson(2), {
      speculative: true,
      runtimeLoader,
    });
    const opened = await startEarlyShakaPreload(lesson(3), { runtimeLoader });
    assert.notEqual(opened, null);
    assert.equal(getEarlyShakaPreloadSession(), opened);
  });

  it("switched off, the next lesson's goes for a lesson rested on", async () => {
    const { kept, guess, now } = await rested(lesson(2), lesson(3, OFF));
    assert.notEqual(guess, null);
    assert.equal(now, guess);
    assert.equal(kept?.consumed, true);
  });

  it("a playing video is not loaded again when the switch changes", () => {
    const on = lesson(2, { streaming: { bufferingGoal: 60 } });
    const off = lesson(2, {
      streaming: { bufferingGoal: 60, preparedLessonKept: false },
    });
    assert.equal(areVideoSourcesLoadEquivalent(on, off), true);
  });

  /**
   * Lesson 2 prepared in the hidden element on a slow line (each load of it
   * takes 7 s) and opened 0.1 s later. Gives how long the open took and how
   * often the lesson was loaded.
   */
  async function openedHalfReady(more: Partial<VideoSource> = {}) {
    void runClock();
    const shaka = createFakeShaka();
    let loads = 0;
    shaka.hooks.load = async (_player, asset) => {
      const src =
        typeof asset === "string" ? asset : (asset as { src?: string }).src;
      if (src !== lesson(2).src) return;
      loads += 1;
      await sleep(7_000);
    };
    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const controller = new PlayerController(engine);
    close = () => controller.destroy();
    await controller.attachMedia(new FakeMedia().asVideo());
    engine.setStandbyMedia(new FakeMedia().asVideo());
    await controller.load({ source: lesson(1) });
    await startEarlyShakaPreload(lesson(2, more), {
      runtimeLoader: shaka.runtimeLoader(),
      speculative: true,
    });
    await sleep(100);
    const started = Date.now();
    await controller.load({ source: lesson(2, more) });
    return {
      seconds: (Date.now() - started) / 1000,
      loads,
      lifecycle: engine.getSnapshot().lifecycle,
      source: engine.getSnapshot().source?.id,
    };
  }

  it("still loading when it is opened, it is taken over, not started again", async () => {
    const { seconds, ...rest } = await openedHalfReady();
    assert.deepEqual(rest, {
      loads: 1,
      lifecycle: "ready",
      source: "lesson-2",
    });
    assert.ok(seconds < 8, `the lesson took ${seconds} s to open`);
  });

  it("switched off, a slow one is given up and the lesson loaded again", async () => {
    const { seconds, ...rest } = await openedHalfReady(OFF);
    assert.deepEqual(rest, {
      loads: 2,
      lifecycle: "ready",
      source: "lesson-2",
    });
    assert.ok(seconds > 12, `the lesson took ${seconds} s to open`);
  });

  it("a lesson opened while one is taken over is the one that shows", async () => {
    void runClock();
    const shaka = createFakeShaka();
    shaka.hooks.load = async (_player, asset) => {
      if (typeof asset !== "string") await sleep(7_000);
    };
    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const controller = new PlayerController(engine);
    close = () => controller.destroy();
    await controller.attachMedia(new FakeMedia().asVideo());
    engine.setStandbyMedia(new FakeMedia().asVideo());
    await controller.load({ source: lesson(1) });
    await startEarlyShakaPreload(lesson(2), {
      runtimeLoader: shaka.runtimeLoader(),
      speculative: true,
    });
    await sleep(100);
    void controller.load({ source: lesson(2) }).catch(() => undefined);
    await sleep(6_500);
    assert.equal(shaka.players[1]?.dead, false, "it was not taken over");
    await controller.load({ source: lesson(3) });
    await sleep(2_000);
    const { lifecycle, source, error } = engine.getSnapshot();
    assert.deepEqual(
      { lifecycle, source: source?.id, error },
      { lifecycle: "ready", source: "lesson-3", error: null },
    );
  });
});
