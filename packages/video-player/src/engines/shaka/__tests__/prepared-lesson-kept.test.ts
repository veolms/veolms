/// <reference types="node" />
/**
 * The next lesson's preparation, made in a lesson's last minute, is not
 * thrown away for a weaker guess: it stays when the pointer rests on another
 * lesson. `preparedLessonKept: false` turns that off.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import type { VideoSource } from "../../../core/types";
import { areVideoSourcesLoadEquivalent } from "../../../react/loadRequestEquality";
import {
  getEarlyShakaPreloadSession,
  setEarlyShakaPreloadSessionForTests,
  startEarlyShakaPreload,
} from "../shaka-early-preload";
import { createFakeShaka, installFakeElementClasses } from "./fakePlayback";

installFakeElementClasses();

const OFF = { streaming: { preparedLessonKept: false } };
const lesson = (n: number, more: Partial<VideoSource> = {}): VideoSource => ({
  id: `lesson-${n}`,
  src: `https://x.test/${n}.mpd`,
  ...more,
});

describe("a lesson prepared before it is opened", () => {
  afterEach(() => setEarlyShakaPreloadSessionForTests(null));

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

  it("the next lesson's stays also when the pointer rested on it first", async () => {
    const runtimeLoader = createFakeShaka().runtimeLoader();
    const hover = { warmLicence: true, speculative: true, runtimeLoader };
    const kept = await startEarlyShakaPreload(lesson(2), hover);
    await startEarlyShakaPreload(lesson(2), {
      speculative: true,
      runtimeLoader,
    });
    const guess = await startEarlyShakaPreload(lesson(3), hover);
    assert.equal(guess, null, "the guess took the player's place");
    assert.equal(getEarlyShakaPreloadSession(), kept);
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
});
