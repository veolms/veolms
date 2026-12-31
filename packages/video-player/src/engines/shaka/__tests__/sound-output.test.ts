/// <reference types="node" />
/** A sound output that fails is not a broken video. */
import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";

import { resetVideoCodecChoiceForTests } from "../codec-choice";
import { sleep } from "./fakePlayback";
import { lessonOnComputer } from "./lessonOnComputer";

describe("a sound output that fails", () => {
  const WORDS = "AUDIO_RENDERER_ERROR: audio render error";

  async function lessonWithSound(t: TestContext, id: string) {
    const lesson = await lessonOnComputer(t, id);
    const { shaka, controller, media, high, low } = lesson;
    const runtime = (await shaka.runtimeLoader()()) as unknown as {
      util: { Error: { Category: Record<string, number> } };
    };
    runtime.util.Error.Category.MEDIA = 3;
    Object.assign(high, { videoCodec: "av01.0.08M.08" });
    Object.assign(low, { videoCodec: "av01.0.08M.08" });
    lesson.saved.set(
      "veolms.videoCodec",
      JSON.stringify({ choice: "av1", reason: "hardware", at: Date.now() }),
    );
    resetVideoCodecChoiceForTests();
    t.after(() => resetVideoCodecChoiceForTests());
    const starts: unknown[] = [];
    const player = shaka.players[0]!;
    const load = player.load.bind(player);
    Object.assign(player, {
      load: (asset: unknown, startTime: unknown) => {
        starts.push(startTime);
        return load(asset);
      },
    });
    const told: string[] = [];
    controller.engine.on("error", ({ error }) =>
      told.push(`${error.code}${error.fatal ? " fatal" : ""}`),
    );
    const soundFails = async (time: number) => {
      media.currentTime = time;
      Object.assign(media, { error: { code: 3, message: WORDS } });
      media.dispatchEvent(new Event("error"));
      Object.assign(media, { error: null });
      await sleep(50);
    };
    /** Shaka's own report of the element's error, which comes after it. */
    const shakaReports = async () => {
      player.listeners.get("error")!({
        detail: { code: 3016, severity: 2, category: 3, data: [3, 0, WORDS] },
      });
      await sleep(50);
    };
    /** Nothing says the video, its place or its codec is bad. */
    const nothingBlamed = () => {
      assert.equal(lesson.saved.get("veolms.av1FailedLessons"), undefined);
      assert.equal(lesson.saved.get("veolms.lowerQualityLessons"), undefined);
      assert.deepEqual(lesson.notices, []);
      for (const { restrictions } of shaka.configs) {
        if (restrictions)
          assert.deepEqual(restrictions, { maxHeight: Infinity });
      }
    };
    const error = () => controller.engine.getSnapshot().error?.code ?? null;
    return {
      ...lesson,
      starts,
      told,
      soundFails,
      shakaReports,
      nothingBlamed,
      error,
    };
  }

  it("is loaded once more at the same place, then has its own card", async (t) => {
    const lesson = await lessonWithSound(t, "sound-1");

    await lesson.soundFails(40);
    assert.deepEqual(lesson.starts, [40]);
    assert.equal(lesson.error(), null);
    lesson.nothingBlamed();

    await lesson.soundFails(41);
    assert.deepEqual(lesson.starts, [40]);
    assert.equal(lesson.error(), "SOUND_OUTPUT_FAILED");
    // Shaka's report of the same failure does not take the card's place.
    await lesson.shakaReports();
    assert.equal(lesson.error(), "SOUND_OUTPUT_FAILED");
    assert.deepEqual(lesson.told, [
      "MEDIA_ERR_DECODE",
      "SOUND_OUTPUT_FAILED fatal",
    ]);
    lesson.nothingBlamed();

    // Try again: the lesson, and one more load by itself.
    await lesson.controller.engine.load(
      { id: "sound-1", src: "https://x.test/sound-1.mpd" },
      { startTime: 41 },
    );
    assert.equal(lesson.error(), null);
    await lesson.soundFails(50);
    assert.deepEqual(lesson.starts, [40, 41, 50]);
    await lesson.soundFails(51);
    assert.deepEqual(lesson.starts, [40, 41, 50]);
    assert.equal(lesson.error(), "SOUND_OUTPUT_FAILED");
  });

  it("is not taken for two when Shaka tells of it after the video element", async (t) => {
    const lesson = await lessonWithSound(t, "sound-2");
    await lesson.soundFails(40);
    await lesson.shakaReports();
    // Shaka's own mending may have stopped the new load: the same once more.
    assert.deepEqual(lesson.starts, [40, 40]);
    await lesson.shakaReports();
    assert.deepEqual(lesson.starts, [40, 40]);
    assert.equal(lesson.error(), null);
    lesson.nothingBlamed();
  });

  it("is one failure too when Shaka tells of it before the video element", async (t) => {
    const lesson = await lessonWithSound(t, "sound-6");
    const { media } = lesson;
    media.currentTime = 40;
    Object.assign(media, { error: { code: 3, message: WORDS } });
    const told = lesson.shakaReports();
    // Listeners of one event: the reload has begun in between.
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
    assert.equal(lesson.controller.engine.getSnapshot().lifecycle, "loading");
    media.dispatchEvent(new Event("error"));
    Object.assign(media, { error: null });
    await told;
    assert.deepEqual(lesson.starts, [40]);
    assert.equal(lesson.error(), null);
    assert.deepEqual(lesson.told, ["SHAKA_3016"]);
    lesson.nothingBlamed();
  });

  it("is loaded once more again after a minute of good playback", async (t) => {
    const realInterval = window.setInterval;
    t.mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
    Object.assign(window, { setInterval: globalThis.setInterval });
    t.after(() => Object.assign(window, { setInterval: realInterval }));
    const lesson = await lessonWithSound(t, "sound-7");
    const { media } = lesson;
    media.requestVideoFrameCallback = () => 0;
    const play = (seconds: number) => {
      media.paused = false;
      for (let second = 0; second < seconds; second += 1) {
        media.currentTime += 1;
        t.mock.timers.tick(1_000);
      }
    };
    await lesson.soundFails(40);
    // Time that passes in a pause proves nothing.
    media.paused = true;
    t.mock.timers.tick(90_000);
    play(61);
    await lesson.soundFails(200);
    assert.deepEqual(lesson.starts, [40, 200]);
    assert.equal(lesson.error(), null);

    media.paused = true;
    t.mock.timers.tick(90_000);
    play(30);
    await lesson.soundFails(240);
    assert.deepEqual(lesson.starts, [40, 200]);
    assert.equal(lesson.error(), "SOUND_OUTPUT_FAILED");
  });

  it("is loaded again three times in a lesson at most, however long it played between", async (t) => {
    const realInterval = window.setInterval;
    t.mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
    Object.assign(window, { setInterval: globalThis.setInterval });
    t.after(() => Object.assign(window, { setInterval: realInterval }));
    const lesson = await lessonWithSound(t, "sound-8");
    const { media } = lesson;
    media.requestVideoFrameCallback = () => 0;
    const failsAfterAMinute = async (time: number) => {
      media.paused = false;
      for (let second = 0; second < 61; second += 1) {
        media.currentTime += 1;
        t.mock.timers.tick(1_000);
      }
      await lesson.soundFails(time);
    };
    for (const time of [100, 200, 300]) await failsAfterAMinute(time);
    assert.deepEqual(lesson.starts, [100, 200, 300]);
    assert.equal(lesson.error(), null);
    await failsAfterAMinute(400);
    assert.deepEqual(lesson.starts, [100, 200, 300]);
    assert.equal(lesson.error(), "SOUND_OUTPUT_FAILED");

    // Try again starts over.
    await lesson.controller.engine.load(
      { id: "sound-8", src: "https://x.test/sound-8.mpd" },
      { startTime: 400 },
    );
    await failsAfterAMinute(500);
    assert.deepEqual(lesson.starts, [100, 200, 300, 400, 500]);
    assert.equal(lesson.error(), null);
  });

  it("keeps the quality picked by hand", async (t) => {
    const lesson = await lessonWithSound(t, "sound-3");
    const { engine } = lesson.controller;
    const picked = engine
      .getSnapshot()
      .qualities.find((quality) => quality.height === 720)!;
    engine.selectQuality(picked.id);
    lesson.plays(lesson.low);
    await lesson.soundFails(40);
    assert.deepEqual(lesson.starts, [40]);
    const { autoQuality, selectedQualityId } = engine.getSnapshot();
    assert.equal(autoQuality, false);
    assert.equal(selectedQualityId, picked.id);
  });

  it("shows the card when the load itself meets it", async (t) => {
    const lesson = await lessonWithSound(t, "sound-5");
    let failed = false;
    lesson.shaka.hooks.load = () => {
      failed = true;
      Object.assign(lesson.media, { error: { code: 3, message: WORDS } });
      lesson.media.dispatchEvent(new Event("error"));
      Object.assign(lesson.media, { error: null });
      throw new Error("the element is in error");
    };
    await lesson.soundFails(40);
    assert.ok(failed);
    assert.deepEqual(lesson.starts, [40]);
    assert.equal(lesson.error(), "SOUND_OUTPUT_FAILED");
    lesson.nothingBlamed();
  });

  /**
   * As in Chrome: the element plays and stops with its events, and Shaka puts
   * a new media source on it after a failure, which plays on if the element
   * was playing when Shaka heard of the failure.
   */
  async function lessonThatShakaMends(t: TestContext, id: string) {
    const lesson = await lessonWithSound(t, id);
    const { media } = lesson;
    Object.assign(document, {
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    lesson.controller.activate();
    const cards: (string | null)[] = [];
    lesson.controller.engine.on("snapshotchange", ({ error }) => {
      const now = error?.code ?? null;
      if (now !== (cards.at(-1) ?? null)) cards.push(now);
    });
    media.play = async () => {
      if (!media.paused) return;
      media.paused = false;
      media.dispatchEvent(new Event("play"));
      media.dispatchEvent(new Event("playing"));
    };
    media.pause = () => {
      if (media.paused) return;
      media.paused = true;
      media.dispatchEvent(new Event("pause"));
    };
    lesson.shaka.hooks.load = () => {
      media.paused = true;
    };
    const fails = async (time: number, first: "element" | "shaka") => {
      media.currentTime = time;
      Object.assign(media, { error: { code: 3, message: WORDS } });
      let playing = !media.paused;
      media.dispatchEvent(new Event("error"));
      if (first === "element") playing = !media.paused;
      const loads = lesson.starts.length;
      await sleep(20);
      Object.assign(media, { error: null });
      // A load of ours took the element over: Shaka's mending ends there.
      if (lesson.starts.length > loads) return;
      media.currentTime = 0;
      media.paused = true;
      media.dispatchEvent(new Event("emptied"));
      media.dispatchEvent(new Event("loadedmetadata"));
      media.currentTime = time;
      if (playing) await media.play();
      media.currentTime += 1;
      media.dispatchEvent(new Event("timeupdate"));
      await sleep(20);
    };
    return { ...lesson, cards, fails };
  }

  for (const first of ["element", "shaka"] as const) {
    it(`keeps its card while Shaka mends the stream, the ${first} hearing of it first`, async (t) => {
      const lesson = await lessonThatShakaMends(t, `sound-card-${first}`);
      const { controller, media } = lesson;
      await controller.play();
      await lesson.fails(40, first);
      assert.equal(media.paused, false);
      assert.deepEqual(lesson.cards, []);

      await lesson.fails(50, first);
      assert.deepEqual(lesson.starts, [40]);
      assert.deepEqual(lesson.cards, ["SOUND_OUTPUT_FAILED"]);
      assert.equal(controller.getSnapshot().media.lifecycle, "error");
      assert.equal(media.paused, true, "it plays on behind the card");
      assert.equal(
        controller.getSnapshot().media.playing,
        false,
        "the page thinks that it plays",
      );

      // The card's button.
      await controller.reload();
      assert.equal(lesson.error(), null);
      assert.equal(lesson.starts.length, 2);
      assert.equal(media.paused, false, "Try again does not play");
    });
  }

  it("keeps its card when the load that meets it ends well all the same", async (t) => {
    const lesson = await lessonThatShakaMends(t, "sound-card-load");
    const { controller, media } = lesson;
    await controller.play();
    lesson.shaka.hooks.load = () => {
      media.paused = true;
      Object.assign(media, { error: { code: 3, message: WORDS } });
      media.dispatchEvent(new Event("error"));
      Object.assign(media, { error: null });
    };
    await lesson.soundFails(40);
    assert.deepEqual(lesson.starts, [40]);
    assert.deepEqual(lesson.cards, ["SOUND_OUTPUT_FAILED"]);
    assert.equal(media.paused, true);
  });

  it("is one failure when the video element has its error only after the first report", async (t) => {
    const lesson = await lessonThatShakaMends(t, "sound-late-element");
    const { media } = lesson;
    media.currentTime = 40;
    const told = lesson.shakaReports();
    Object.assign(media, { error: { code: 3, message: WORDS } });
    media.dispatchEvent(new Event("error"));
    Object.assign(media, { error: null });
    await told;
    assert.deepEqual(lesson.starts, [40]);
    assert.deepEqual(lesson.cards, []);
  });

  it("is one failure however late Shaka tells of it", async (t) => {
    const lesson = await lessonThatShakaMends(t, "sound-late-shaka");
    let finish = () => {};
    lesson.shaka.hooks.load = () =>
      new Promise<void>((resolve) => (finish = resolve));
    await lesson.soundFails(40);
    await sleep(2_600); // Past the window a second report counts as the same.
    await lesson.shakaReports();
    finish();
    await sleep(20);
    assert.deepEqual(lesson.cards, []);
    lesson.shaka.hooks.load = undefined;
    await lesson.shakaReports();
    assert.deepEqual(lesson.cards, []);
    assert.equal(lesson.error(), null);
  });

  it("of the lesson being left is not the next one's", async (t) => {
    const lesson = await lessonThatShakaMends(t, "sound-left");
    const next = lesson.controller.load({
      source: { id: "sound-next", src: "https://x.test/sound-next.mpd" },
    });
    await lesson.soundFails(40);
    await next;
    assert.deepEqual(lesson.cards, []);
    assert.equal(lesson.error(), null);
  });

  it("leaves a real decode error to the ladder: AV1 goes to H.264", async (t) => {
    const lesson = await lessonWithSound(t, "sound-4");
    await lesson.failAt(40);
    assert.ok(lesson.saved.get("veolms.av1FailedLessons"));
  });
});
