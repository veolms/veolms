/// <reference types="node" />
/**
 * A lesson slow to show its first picture shows a still of itself: from the
 * place it starts at, one small sheet, behind the video's own requests, and
 * never of another lesson or another place.
 */
import assert from "node:assert/strict";
import { describe, it, mock, type TestContext } from "node:test";

import { SpriteStoryboardLoader } from "../SpriteStoryboardLoader";
import {
  START_STILL_AFTER_MS,
  START_STILL_MIN_BANDWIDTH,
  watchStartStill,
} from "../startStill";
import type { StoryboardFrame } from "../storyboardTypes";

const INDEX = {
  version: 1,
  duration: 1_000,
  // 25 pictures a sheet, one every 10 s: 250 s a sheet.
  coarse: {
    interval: 10,
    width: 160,
    height: 90,
    columns: 5,
    rows: 5,
    frameCount: 100,
    sheets: ["c0.jpg", "c1.jpg", "c2.jpg", "c3.jpg"],
  },
};

function storyboard(t: TestContext, answer = true) {
  const asked: { file: string; priority?: string }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (
    url: string,
    init: RequestInit & { priority?: string },
  ) => {
    const file = url.split("/").at(-1)!;
    asked.push({ file, priority: init.priority });
    if (!answer) return new Response("", { status: 404 });
    return file === "index.json"
      ? Response.json(INDEX)
      : new Response(new Uint8Array([1]));
  }) as unknown as typeof fetch;
  Object.assign(globalThis, {
    createImageBitmap: async () => ({ close() {} }),
  });
  const loader = new SpriteStoryboardLoader({
    indexUrl: "https://x.test/s/index.json",
    onFrames: () => assert.fail("the seek preview is not touched"),
  });
  t.after(() => {
    loader.destroy();
    globalThis.fetch = real;
    Reflect.deleteProperty(globalThis, "createImageBitmap");
  });
  return { asked, loader };
}

describe("the still of a storyboard", () => {
  it("is the picture for the time, from one sheet, at low priority", async (t) => {
    const { asked, loader } = storyboard(t);
    const frame = await loader.still(437);
    assert.deepEqual(asked, [
      { file: "index.json", priority: "low" },
      { file: "c1.jpg", priority: "low" },
    ]);
    // Picture 43: the 18th of the second sheet, its fourth row and column.
    assert.equal(frame?.startTime, 430);
    assert.deepEqual([frame?.x, frame?.y], [3 * 160, 3 * 90]);
  });

  it("is none where the lesson has no storyboard", async (t) => {
    const { asked, loader } = storyboard(t, false);
    assert.equal(await loader.still(0), null);
    assert.equal(asked.length, 1);
  });
});

const FAST_LINE = 20_000_000;

/** A player with lesson "old" on screen, and a storyboard that answers. */
function opening(t: TestContext, line: number | null = FAST_LINE) {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const media = {
    lifecycle: "ready",
    awaitingPicture: false,
    error: null as unknown,
    source: { id: "old" } as {
      id: string;
      startTime?: number;
      streaming?: { stillBeforePicture?: boolean };
    },
  };
  const listeners = new Set<() => void>();
  const times: number[] = [];
  let answer: (frame: StoryboardFrame) => void = () => undefined;
  let still: StoryboardFrame | null = null;
  const controller = {
    getSnapshot: () => ({ media }),
    startPlace: () => media.source.startTime ?? 0,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setStartStill: (frame: StoryboardFrame | null) => void (still = frame),
  };
  const loader = {
    still: (time: number) => {
      times.push(time);
      return new Promise<StoryboardFrame>((resolve) => (answer = resolve));
    },
  };
  return {
    times,
    still: () => still,
    watch: () => watchStartStill(controller as never, loader, () => line),
    set: (change: Partial<typeof media>) => {
      Object.assign(media, change);
      for (const listener of [...listeners]) listener();
    },
    wait: (ms: number) => mock.timers.tick(ms),
    answer: async () => {
      answer({ id: "still" } as StoryboardFrame);
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

describe("a lesson being opened", () => {
  const lesson = { id: "new", startTime: 437 };

  it("shows its still for the place it starts at, until its first picture", async (t) => {
    const player = opening(t);
    player.watch();
    player.set({ source: lesson, awaitingPicture: true });
    player.wait(START_STILL_AFTER_MS);
    assert.deepEqual(player.times, [437]);
    await player.answer();
    assert.ok(player.still());
    player.set({ awaitingPicture: false });
    assert.equal(player.still(), null);
    // A repair later on is somewhere else in the lesson.
    player.set({ awaitingPicture: true });
    player.wait(START_STILL_AFTER_MS * 2);
    assert.equal(player.times.length, 1);
  });

  it("is seen as opening although the player names it before it waits", (t) => {
    const player = opening(t);
    player.watch();
    // The order of MediaElementEngineBase.startLoading.
    player.set({ source: lesson, lifecycle: "loading" });
    player.set({ awaitingPicture: true });
    player.wait(START_STILL_AFTER_MS);
    assert.deepEqual(player.times, [437]);
  });

  it("asks for none when its picture comes soon", (t) => {
    const player = opening(t);
    player.watch();
    player.set({ source: lesson, awaitingPicture: true });
    player.wait(START_STILL_AFTER_MS - 1);
    player.set({ awaitingPicture: false });
    player.wait(START_STILL_AFTER_MS);
    assert.deepEqual(player.times, []);
  });

  it("handed over with its picture, shows none at a later reload", (t) => {
    const player = opening(t);
    player.watch();
    player.set({ source: lesson });
    player.set({ awaitingPicture: true });
    player.wait(START_STILL_AFTER_MS);
    assert.deepEqual(player.times, []);
  });

  it("shows none that arrives after the next lesson, the first picture or a failure", async (t) => {
    for (const change of ["next", "picture", "failure"]) {
      const player = opening(t);
      const end = player.watch();
      player.set({ source: lesson, awaitingPicture: true });
      player.wait(START_STILL_AFTER_MS);
      if (change === "next") end();
      if (change === "picture") player.set({ awaitingPicture: false });
      if (change === "failure") player.set({ error: new Error("locked") });
      await player.answer();
      assert.equal(player.still(), null, change);
      mock.timers.reset();
    }
  });

  it("takes the place of the new lesson when it follows one still opening", async (t) => {
    const player = opening(t);
    // The storyboard is the new lesson's already, the old one still waits.
    player.set({ source: { id: "old", startTime: 90 }, awaitingPicture: true });
    player.watch();
    player.wait(START_STILL_AFTER_MS);
    await player.answer();
    player.set({ source: lesson });
    assert.equal(player.still(), null);
    player.wait(START_STILL_AFTER_MS);
    assert.deepEqual(player.times, [90, 437]);
    await player.answer();
    assert.ok(player.still());
  });

  it("asks for none on a line slow or never measured: it would hold the picture back", (t) => {
    for (const line of [null, 3_000_000, START_STILL_MIN_BANDWIDTH - 1]) {
      const player = opening(t, line);
      player.watch();
      player.set({ source: lesson, awaitingPicture: true });
      player.wait(START_STILL_AFTER_MS * 5);
      assert.deepEqual(player.times, [], String(line));
      mock.timers.reset();
    }
  });

  it("shows none where it is turned off", (t) => {
    const player = opening(t);
    player.watch();
    player.set({
      source: { ...lesson, streaming: { stillBeforePicture: false } },
      awaitingPicture: true,
    });
    player.wait(START_STILL_AFTER_MS);
    assert.deepEqual(player.times, []);
  });

  it("shows none of the lesson before in one where it is turned off", async (t) => {
    const player = opening(t);
    player.watch();
    player.set({ source: { id: "first" }, awaitingPicture: true });
    player.wait(START_STILL_AFTER_MS);
    player.set({
      source: { id: "next", streaming: { stillBeforePicture: false } },
    });
    await player.answer();
    assert.equal(player.still(), null);
  });
});
