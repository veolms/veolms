/// <reference types="node" />
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";

import {
  canSeekToRecover,
  isDecoderBoundFailure,
  PlaybackRecoveryStateManager,
  STARVED_NUDGE_MAX_ATTEMPTS,
  STARVED_NUDGE_RECOVERY_RESET_MS,
  starvedNudgeDelayMs,
  StarvedNudgeTracker,
} from "../playbackRecovery";
import { PlayerController } from "../../../react/PlayerController";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import { createFakeShaka, FakeMedia, sleep } from "./fakePlayback";

describe("StarvedNudgeTracker", () => {
  it("applies exponential backoff (10s -> 20s -> 40s) and caps retries at 3", () => {
    assert.equal(starvedNudgeDelayMs(0), 10_000);
    assert.equal(starvedNudgeDelayMs(1), 20_000);
    assert.equal(starvedNudgeDelayMs(2), 40_000);
    assert.equal(starvedNudgeDelayMs(3), 40_000);

    const tracker = new StarvedNudgeTracker();

    // Attempt 1 allowed after 10s when genuinely empty at playhead
    assert.equal(
      tracker.evaluate({
        now: 9_999,
        starvedSince: 0,
        aheadSeconds: 0,
        readyState: 2,
        decoderPressured: false,
      }).allowSeekNudge,
      false,
    );
    const first = tracker.evaluate({
      now: 10_000,
      starvedSince: 0,
      aheadSeconds: 0.05,
      readyState: 2,
      decoderPressured: false,
    });
    assert.equal(first.allowSeekNudge, true);
    assert.equal(first.allowRetryStreaming, true);
    tracker.recordAttempt(10_000);

    // Attempt 2 blocked before 20s backoff elapses since previous nudge
    const tooSoon = tracker.evaluate({
      now: 25_000,
      starvedSince: 5_000,
      aheadSeconds: 0,
      readyState: 2,
      decoderPressured: false,
    });
    assert.equal(tooSoon.allowSeekNudge, false);
    assert.equal(tooSoon.reason, "backoff-wait");

    const second = tracker.evaluate({
      now: 30_000,
      starvedSince: 10_000,
      aheadSeconds: 0,
      readyState: 2,
      decoderPressured: false,
    });
    assert.equal(second.allowSeekNudge, true);
    tracker.recordAttempt(30_000);

    // Attempt 3 requires 40s backoff
    assert.equal(
      tracker.evaluate({
        now: 69_999,
        starvedSince: 10_000,
        aheadSeconds: 0,
        readyState: 2,
        decoderPressured: false,
      }).reason,
      "backoff-wait",
    );
    const third = tracker.evaluate({
      now: 70_000,
      starvedSince: 30_000,
      aheadSeconds: 0,
      readyState: 2,
      decoderPressured: false,
    });
    assert.equal(third.allowSeekNudge, true);
    tracker.recordAttempt(70_000);
    assert.equal(tracker.attempts, STARVED_NUDGE_MAX_ATTEMPTS);

    // Attempt 4 permanently capped without sustained healthy playback
    const capped = tracker.evaluate({
      now: 200_000,
      starvedSince: 80_000,
      aheadSeconds: 0,
      readyState: 2,
      decoderPressured: false,
    });
    assert.equal(capped.allowSeekNudge, false);
    assert.equal(capped.allowRetryStreaming, false);
    assert.equal(capped.reason, "retry-limit-reached");
  });

  it("never seeks when decoder-pressured, future data ready, or buffered ahead", () => {
    const tracker = new StarvedNudgeTracker();

    const decoderBound = tracker.evaluate({
      now: 10_000,
      starvedSince: 0,
      aheadSeconds: 0,
      readyState: 2,
      decoderPressured: true,
    });
    assert.equal(decoderBound.allowSeekNudge, false);
    assert.equal(decoderBound.allowRetryStreaming, false);
    assert.equal(decoderBound.reason, "decoder-bound");

    const bufferedAhead = tracker.evaluate({
      now: 10_000,
      starvedSince: 0,
      aheadSeconds: 0.4,
      readyState: 2,
      decoderPressured: false,
    });
    assert.equal(bufferedAhead.allowSeekNudge, false);
    assert.equal(bufferedAhead.allowRetryStreaming, true);
    assert.equal(bufferedAhead.reason, "buffered-ahead");

    const futureDataReady = tracker.evaluate({
      now: 10_000,
      starvedSince: 0,
      aheadSeconds: 0.1,
      readyState: 3,
      decoderPressured: false,
    });
    assert.equal(futureDataReady.allowSeekNudge, false);
    assert.equal(futureDataReady.allowRetryStreaming, true);
    assert.equal(futureDataReady.reason, "buffered-ahead");
  });

  it("resets nudge budget only after sustained healthy progress", () => {
    const tracker = new StarvedNudgeTracker();
    tracker.recordAttempt(10_000);
    tracker.recordProgress(11_000, true);
    tracker.recordProgress(20_000, false); // brief interruption breaks streak
    assert.equal(tracker.attempts, 1);

    tracker.recordProgress(25_000, true);
    tracker.recordProgress(25_000 + STARVED_NUDGE_RECOVERY_RESET_MS, true);
    assert.equal(tracker.attempts, 0);
  });
});

describe("decoder-bound seek guards", () => {
  it("flags decoder-bound failures and refuses recovery skip seeks for them", () => {
    assert.equal(isDecoderBoundFailure("PLAYHEAD_FROZEN"), true);
    assert.equal(isDecoderBoundFailure("NO_VIDEO_FRAMES"), true);
    assert.equal(isDecoderBoundFailure("STREAM_STARVED"), false);

    assert.equal(canSeekToRecover("PLAYHEAD_FROZEN", false), false);
    assert.equal(canSeekToRecover("NO_VIDEO_FRAMES", false), false);
    assert.equal(canSeekToRecover("STREAM_STARVED", true), false);
    assert.equal(canSeekToRecover("STREAM_STARVED", false), true);
  });
});

describe("PlaybackRecoveryStateManager", () => {
  it("preserves speed, live play/pause intent, position, and manual/auto quality across recovery", () => {
    const state = new PlaybackRecoveryStateManager();
    state.setPlayIntent(true);
    state.setQualityChoice("manual", 720);

    const first = state.beginRecoveryAttempt(1_000, 42.5);
    assert.equal(first.allowed, true);
    assert.equal(first.attempt, 1);
    assert.equal(first.maxAutoHeight, null);
    assert.equal(state.inFlight, true);
    assert.equal(state.isStuckNearLastRecovery(45), true);

    // User pauses while async reload is in flight; restore snapshot honors the pause.
    state.setPlayIntent(false);
    const snap = state.buildRestoreSnapshot({
      startTime: 42.5,
      fallbackPlaying: true,
      currentDesiredRate: 1.75,
      fallbackRate: 1,
    });
    assert.deepEqual(snap, {
      startTime: 42.5,
      playing: false,
      rate: 1.75,
      qualityMode: "manual",
      manualHeight: 720,
      maxAutoHeight: null,
    });
    state.finishRecoveryAttempt();
    assert.equal(state.inFlight, false);

    // Second recovery within window steps Auto cap to <=720p when in auto mode.
    state.setQualityChoice("auto", null);
    const second = state.beginRecoveryAttempt(2_000, 43.0);
    assert.equal(second.allowed, true);
    assert.equal(second.attempt, 2);
    assert.equal(second.maxAutoHeight, 720);
    state.finishRecoveryAttempt();

    const third = state.beginRecoveryAttempt(3_000, 44.0);
    assert.equal(third.allowed, true);
    assert.equal(third.attempt, 3);

    const fourth = state.beginRecoveryAttempt(4_000, 44.5);
    assert.equal(fourth.allowed, false);

    // Codec switch clears failure history while keeping manual quality / play intent intact.
    state.setQualityChoice("manual", 1080);
    state.setPlayIntent(true);
    state.clearRecoveryHistory();
    assert.equal(state.recentAttemptCount, 0);
    assert.equal(state.manualHeight, 1080);
    assert.equal(state.desiredPlaying, true);
  });
});

describe("a line that is cut while a lesson plays", () => {
  const lesson = (n: number) => ({
    source: { id: `lesson-${n}`, src: `https://x.test/${n}.mpd` },
  });
  const realWindowTimers = {
    setInterval: window.setInterval,
    clearInterval: window.clearInterval,
    setTimeout: window.setTimeout,
    clearTimeout: window.clearTimeout,
  };
  let close = async () => {};
  afterEach(async () => {
    mock.timers.reset();
    Object.assign(window, realWindowTimers);
    setOnLine(true);
    await close();
  });

  function setOnLine(value: boolean): void {
    Object.defineProperty(navigator, "onLine", { value, configurable: true });
  }

  /** Lets `ms` pass, with everything that waits on promises in between. */
  async function pass(ms: number): Promise<void> {
    for (let gone = 0; gone < ms; gone += 100) {
      mock.timers.tick(100);
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  /** A lesson playing on a line the test cuts, under a clock it moves. */
  async function playing() {
    mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
    const intervals = new Set<ReturnType<typeof setInterval>>();
    Object.assign(window, {
      setInterval: (run: () => void, ms: number) => {
        const id = setInterval(run, ms);
        intervals.add(id);
        return id;
      },
      clearInterval: (id: ReturnType<typeof setInterval>) => {
        intervals.delete(id);
        clearInterval(id);
      },
      setTimeout,
      clearTimeout,
    });
    const shaka = createFakeShaka();
    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const controller = new PlayerController(engine);
    void controller.attachMedia(new FakeMedia().asVideo());
    const loaded = controller.load(lesson(1));
    await pass(1_000);
    await loaded;

    const line = { works: true };
    const requests: number[] = [];
    const retries: (number | undefined)[] = [];
    let player = shaka.players.at(-1);
    assert.ok(player);
    const emit = (type: string, event: object = {}) =>
      player?.listeners.get(type)?.(event);
    // One stream of Shaka 5.2.7 (StreamingEngine.retry): a call to retry
    // does nothing unless the stream has failed and no timer of it runs.
    let failed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const fail = (code = 1002, data: unknown[] = []) => {
      failed = true;
      emit("error", { detail: { category: 1, severity: 2, code, data } });
    };
    const retryStreaming = (delaySeconds = 0.1) => {
      retries.push(delaySeconds);
      if (!failed || timer) return true;
      failed = false;
      timer = setTimeout(() => {
        timer = null;
        requests.push(Date.now());
        if (line.works) emit("segmentappended");
        else fail();
      }, delaySeconds * 1_000);
      return true;
    };
    Object.assign(player, { retryStreaming });
    // Shaka drops the streams, and with them their timers.
    const dropping = player;
    for (const end of ["load", "unload", "detach", "destroy"] as const) {
      const real = dropping[end].bind(dropping);
      Object.assign(dropping, {
        [end]: (asset: unknown) => {
          failed = false;
          if (timer) clearTimeout(timer);
          timer = null;
          return real(asset);
        },
      });
    }
    const shakaOnline = () => retryStreaming();
    window.addEventListener("online", shakaOnline);
    close = async () => {
      window.removeEventListener("online", shakaOnline);
      await controller.destroy();
    };
    return {
      engine,
      controller,
      line,
      requests,
      retries,
      intervals,
      emit,
      fail,
      /** The player that has the element now is watched for retries too. */
      watchCurrent() {
        player = shaka.players.at(-1);
        assert.ok(player);
        Object.assign(player, { retryStreaming });
      },
      cut() {
        line.works = false;
        setOnLine(false);
        fail();
      },
    };
  }

  /** How long after `since` the first segment was asked for. */
  const firstAfter = (requests: number[], since: number) =>
    (requests.find((at) => at >= since) ?? Number.POSITIVE_INFINITY) - since;

  it("asks for the video at once when the line is back", async () => {
    const test = await playing();
    test.cut();
    await pass(33_000);
    test.line.works = true;
    setOnLine(true);
    const back = Date.now();
    window.dispatchEvent(new Event("online"));
    await pass(10_000);
    const waited = firstAfter(test.requests, back);
    assert.ok(waited <= 500, `the video was asked for after ${waited} ms`);
    assert.equal(test.engine.getSnapshot().error, null);
  });

  it("finds the line back when the `online` event never comes", async () => {
    const test = await playing();
    test.cut();
    await pass(33_000);
    test.line.works = true;
    setOnLine(true);
    const back = Date.now();
    await pass(10_000);
    const waited = firstAfter(test.requests, back);
    assert.ok(waited <= 1_500, `the video was asked for after ${waited} ms`);
  });

  it("plays on where the browser wrongly says it is offline", async () => {
    const test = await playing();
    test.cut();
    test.line.works = true;
    const back = Date.now();
    await pass(10_000);
    const waited = firstAfter(test.requests, back);
    assert.ok(waited <= 8_100, `the video was asked for after ${waited} ms`);
    // The sound goes on; the picture fails again and must not be left.
    test.fail();
    test.emit("segmentappended");
    const again = Date.now();
    await pass(10_000);
    assert.ok(firstAfter(test.requests, again) <= 8_100);
    assert.equal(test.engine.getSnapshot().error, null);
  });

  it("waits as before after a refusal with the line up", async () => {
    const test = await playing();
    test.fail(1001, ["https://x.test/seg.m4s", 403]);
    assert.deepEqual(test.retries, [1]);
    test.line.works = false;
    await pass(3_500);
    assert.deepEqual(test.retries, [1, 2, 4]);
  });

  it("asks again soon when `online` comes before the line works", async () => {
    const test = await playing();
    test.cut();
    await pass(33_000);
    setOnLine(true);
    window.dispatchEvent(new Event("online"));
    await pass(1_000);
    test.line.works = true;
    const back = Date.now();
    await pass(10_000);
    const waited = firstAfter(test.requests, back);
    assert.ok(waited <= 1_500, `the video was asked for after ${waited} ms`);
  });

  it("does not try on behind an error that is shown", async () => {
    const test = await playing();
    test.cut();
    await pass(2_000);
    test.emit("error", { detail: { category: 9, severity: 2, code: 9999 } });
    assert.equal(test.engine.getSnapshot().lifecycle, "error");
    test.retries.length = 0;
    await pass(20_000);
    assert.deepEqual(test.retries, []);
  });

  for (const end of ["detach", "destroy"] as const) {
    it(`does not wait on after a failure during a ${end}`, async () => {
      const test = await playing();
      setOnLine(false);
      const before = new Set(test.intervals);
      const ended = test.engine[end]();
      test.fail();
      const poll = [...test.intervals].filter((id) => !before.has(id));
      assert.equal(poll.length, 1, "the failure came too late to count");
      await pass(3_000);
      await ended;
      assert.equal(test.intervals.has(poll[0]!), false, "it is still waiting");
    });
  }

  const endings: Record<
    string,
    (test: Awaited<ReturnType<typeof playing>>) => Promise<unknown>
  > = {
    "another load": ({ controller }) => controller.load(lesson(2)),
    "a stop": ({ controller }) => controller.stop(),
    "an unload": ({ engine }) => engine.unload(),
    "a detach": ({ engine }) => engine.detach(),
    "a destroy": ({ controller }) => controller.destroy(),
  };
  for (const [name, end] of Object.entries(endings)) {
    it(`stops waiting for the line after ${name}`, async () => {
      const test = await playing();
      const before = new Set(test.intervals);
      test.cut();
      const [poll] = [...test.intervals].filter((id) => !before.has(id));
      assert.ok(poll);
      await pass(2_000);
      const ended = end(test);
      // Less than a second: by then the wait would notice and end itself.
      await pass(500);
      assert.equal(test.intervals.has(poll), false, "it is still waiting");
      await ended;
      test.watchCurrent();
      test.retries.length = 0;
      await pass(20_000);
      setOnLine(true);
      await pass(2_000);
      assert.deepEqual(test.retries, []);
    });
  }
});

describe("a lesson opened while the one before it is loaded again", () => {
  const MEDIA = 3;
  for (const [failure, data] of [
    ["a decode error", ["PIPELINE_ERROR_DECODE: video decode error"]],
    ["another failure of the video", []],
  ] as const) {
    it(`is not started by it, after ${failure}`, async (t) => {
      const shaka = createFakeShaka();
      const runtime = (await shaka.runtimeLoader()()) as unknown as {
        util: { Error: { Category: Record<string, number> } };
      };
      runtime.util.Error.Category.MEDIA = MEDIA;
      const engine = new ShakaVideoEngine({
        runtimeLoader: shaka.runtimeLoader(),
      });
      const controller = new PlayerController(engine);
      t.after(() => controller.destroy());
      const lesson = (id: string) => ({
        source: { id, src: `https://x.test/${id}.mpd` },
      });
      const media = new FakeMedia();
      let plays = 0;
      media.play = async () => void (plays += 1);
      await controller.attachMedia(media.asVideo());
      await controller.load(lesson("first"));
      media.paused = false;

      const loads: unknown[] = [];
      let next: Promise<unknown> | null = null;
      shaka.hooks.load = async (_player, asset) => {
        loads.push(asset);
        next ??= controller.load(lesson("second"));
        await sleep(20);
      };
      shaka.players[0]!.listeners.get("error")?.({
        detail: { category: MEDIA, severity: 2, code: 3014, data },
      });
      await sleep(200);
      assert.ok(next, "the first lesson was not loaded again");
      await next;
      assert.deepEqual(loads, [
        "https://x.test/first.mpd",
        "https://x.test/second.mpd",
      ]);
      assert.equal(engine.getSnapshot().source?.id, "second");
      assert.equal(plays, 0, "the second lesson was told to play");
    });
  }
});
