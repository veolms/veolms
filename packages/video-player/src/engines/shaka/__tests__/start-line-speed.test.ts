/// <reference types="node" />
/**
 * A lesson opened again finds its first pieces in the browser's own cache.
 * Reading one takes 2 to 40 ms, which Shaka counts as a line of hundreds of
 * megabits, and it asks for the next piece in the top quality. On a fast
 * line that is right; on a slow one the video stopped for it. The top
 * quality is still asked for at once, and that request measures the line:
 * when it would come too late, a quality the line carries is asked for.
 * Run against Shaka's real quality chooser.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { afterEach, describe, it } from "node:test";

import { speedBlindAbrFactory, type ShakaRuntimeLike } from "../shaka-internal";

interface Chooser {
  configure(configuration: unknown): void;
  init(onSwitch: (variant: { height: number }) => void): void;
  setMediaElement(media: unknown): void;
  setVariants(variants: unknown[]): void;
  chooseVariant(): { height: number };
  enable(): void;
  segmentDownloaded(
    ms: number,
    bytes: number,
    allowSwitch: boolean,
    request?: unknown,
    context?: unknown,
  ): void;
  getBandwidthEstimate(): number;
  playbackRateChanged(rate: number): void;
  release(): void;
}

const globals = globalThis as unknown as Record<string, unknown>;
globals.window ??= globalThis;
globals.self ??= globalThis;
const runtime = createRequire(import.meta.url)(
  "shaka-player",
) as ShakaRuntimeLike & {
  util: { PlayerConfiguration: { createDefault(): { abr: object } } };
};

// Newer than this Node, and one of the gaps Shaka fills in a browser.
const maps = Map.prototype as unknown as Record<string, unknown>;
maps.getOrInsertComputed ??= function (
  this: Map<unknown, unknown>,
  key: unknown,
  make: (key: unknown) => unknown,
) {
  if (!this.has(key)) this.set(key, make(key));
  return this.get(key);
};

const LADDER = [
  { height: 360, bandwidth: 430_000 },
  { height: 480, bandwidth: 740_000 },
  { height: 720, bandwidth: 1_300_000 },
  { height: 1080, bandwidth: 2_200_000 },
];
const PIECE_SECONDS = 4;
const REMEMBERED = 1_300_000;
const choosers: Chooser[] = [];
const realEntries = performance.getEntriesByName;
afterEach(() => {
  performance.getEntriesByName = realEntries;
  for (const chooser of choosers.splice(0)) chooser.release();
});

/** A lesson opened again; `held` seconds of it come from the cache. */
function reopenLesson(
  options: { held?: number; automatic?: boolean; rate?: number } = {},
) {
  let held = 0;
  let rate = options.rate ?? 1;
  const media = {
    readyState: 1,
    currentTime: 0,
    playbackRate: rate,
    buffered: {
      get length() {
        return held > 0 ? 1 : 0;
      },
      start: () => 0,
      end: () => held,
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const switches: number[] = [];
  const chooser = speedBlindAbrFactory(runtime)!() as Chooser;
  choosers.push(chooser);
  chooser.configure({
    ...runtime.util.PlayerConfiguration.createDefault().abr,
    enabled: options.automatic ?? true,
    useNetworkInformation: false,
    defaultBandwidthEstimate: REMEMBERED,
    switchInterval: 4,
    bandwidthUpgradeTarget: 0.85,
    bandwidthDowngradeTarget: 0.95,
  });
  chooser.init((variant) => switches.push(variant.height));
  chooser.setMediaElement(media);
  chooser.setVariants(
    LADDER.map((step, id) => ({
      id,
      bandwidth: step.bandwidth,
      height: step.height,
      video: { height: step.height, width: step.height * 2 },
      audio: null,
      allowedByApplication: true,
      allowedByKeySystem: true,
      disabledUntilTime: 0,
    })),
  );
  const first = chooser.chooseVariant().height;
  if (options.automatic ?? true) chooser.enable();
  switches.length = 0;

  const request = (contentType: string, height: number) => ({
    request: {
      uris: [`https://cdn.example.test/${contentType}/${Math.random()}.m4s`],
      requestStartTime: Date.now(),
      contentType,
    },
    context: {
      stream: {
        bandwidth: LADDER.find((step) => step.height === height)?.bandwidth,
      },
      segment: { startTime: 4, endTime: 4 + PIECE_SECONDS },
    },
  });
  const timing = (transferSize: number, encodedBodySize: number) => {
    performance.getEntriesByName = () =>
      [
        { transferSize, encodedBodySize, startTime: performance.now() },
      ] as unknown as PerformanceEntryList;
  };
  return {
    chooser,
    switches,
    first,
    hold(seconds: number) {
      held = seconds;
    },
    /** As Shaka tells it; the video itself stands at 0 while it waits. */
    playAt(speed: number) {
      rate = speed;
      media.playbackRate = 0;
      chooser.playbackRateChanged(speed);
    },
    nextLesson() {
      chooser.setMediaElement(media);
    },
    /** One piece out of the browser's cache, which Shaka takes for speed. */
    fromCache(contentType = "video", ms = 25, bandwidth?: null) {
      const { request: asked, context } = request(contentType, 480);
      if (bandwidth === null) context.stream.bandwidth = undefined;
      timing(0, 360_000);
      chooser.segmentDownloaded(ms, 360_000, true, asked, context);
      held = Math.max(held, options.held ?? PIECE_SECONDS);
    },
    /**
     * A piece of `height` arriving at `speeds` (bits/s, one per report of
     * 120 ms) after `wait` ms without a byte; the video plays meanwhile.
     * At report `retryAt` the line broke, and Shaka asks for all of it again.
     * Returns how many reports came before a smaller piece was asked for.
     */
    arrives(height: number, speeds: number[], wait = 200, retryAt = 0) {
      const { request: asked, context } = request("video", height);
      timing(0, 0);
      let first = true;
      for (const [report, speed] of speeds.entries()) {
        const before = switches.length;
        if (retryAt > 0 && report === retryAt) {
          asked.requestStartTime += 1000;
          first = true;
        }
        const ms = first ? wait + 120 : 120;
        held = Math.max(0, held - (ms / 1000) * rate);
        chooser.segmentDownloaded(
          ms,
          Math.round((speed * 0.12) / 8),
          true,
          asked,
          context,
        );
        first = false;
        if (switches.slice(before).some((next) => next < height)) {
          return report + 1;
        }
      }
      return speeds.length;
    },
    /** A small piece that a fast line brings in one single report. */
    arrivesAtOnce(height: number, speed: number) {
      const { request: asked, context } = request("video", height);
      const bits = context.stream.bandwidth! * PIECE_SECONDS;
      timing(0, 0);
      const ms = 20 + (bits / speed) * 1000;
      chooser.segmentDownloaded(ms, bits / 8, true, asked, context);
    },
  };
}
const steady = (speed: number, reports = 30) =>
  Array.from({ length: reports }, () => speed);

describe("a lesson opened again, its first piece in the browser's cache", () => {
  // Shaka leaves out what comes in under 5 ms, so the same lesson was sharp
  // after one piece or after two, by a millisecond of the disk's time.
  for (const ms of [1, 4, 5]) {
    it(`asks for the top quality after a cached piece read in ${ms} ms`, () => {
      const lesson = reopenLesson();
      lesson.fromCache("video", ms);
      assert.deepEqual(lesson.switches, [1080]);
    });
  }

  it("leaves a quick cached piece out once the line's speed is known", () => {
    // Watched from the network, then back into pieces the browser kept.
    const lesson = reopenLesson();
    lesson.arrives(480, steady(1_500_000));
    const known = lesson.chooser.getBandwidthEstimate();
    lesson.fromCache("video", 3);
    lesson.fromCache("video", 3);
    assert.equal(lesson.chooser.getBandwidthEstimate(), known);
    // The next lesson on the same player: Shaka still knows the line.
    lesson.nextLesson();
    lesson.fromCache("video", 3);
    assert.equal(lesson.chooser.getBandwidthEstimate(), known);
    assert.ok(lesson.switches.every((height) => height <= 480));
  });

  it("leaves a quick cached piece out where a wrong guess could not be corrected", () => {
    // HLS with its sound apart: the picture's own bandwidth is not known.
    const lesson = reopenLesson();
    lesson.fromCache("video", 3, null);
    assert.deepEqual(lesson.switches, []);
  });

  it("asks for the top quality at once, as before", () => {
    const lesson = reopenLesson();
    assert.equal(lesson.first, 480);
    lesson.fromCache();
    assert.deepEqual(lesson.switches, [1080]);
  });

  for (const [speed, carried] of [
    [2_300_000, 720],
    [2_000_000, 480],
    [1_500_000, 480],
    [1_000_000, 360],
  ] as const) {
    it(`goes down to ${carried}p in time on ${speed / 1e6} Mbit/s`, () => {
      const lesson = reopenLesson();
      lesson.fromCache();
      lesson.arrives(1080, steady(speed));
      assert.deepEqual(lesson.switches, [1080, carried]);
    });
  }

  for (const speed of [3_000_000, 5_000_000, 10_000_000, 40_000_000]) {
    it(`stays at 1080p on ${speed / 1e6} Mbit/s`, () => {
      const lesson = reopenLesson();
      lesson.fromCache();
      const reports = Math.ceil((2_200_000 * PIECE_SECONDS) / speed / 0.12);
      lesson.arrives(1080, steady(speed, reports));
      assert.ok(!lesson.switches.some((height) => height < 1080));
    });
  }

  it("stays at 1080p on a line that carries it, with little video held", () => {
    const lesson = reopenLesson({ held: 1.6 });
    lesson.fromCache();
    lesson.arrives(1080, steady(8_000_000, 10));
    assert.deepEqual(lesson.switches, [1080]);
  });

  it("sees a line that was slow at first become fast", () => {
    const lesson = reopenLesson();
    lesson.fromCache();
    lesson.arrives(1080, steady(1_000_000));
    assert.equal(lesson.switches.at(-1), 360);
    for (let piece = 0; piece < 5; piece += 1) {
      lesson.arrivesAtOnce(360, 40_000_000);
    }
    const speed = lesson.chooser.getBandwidthEstimate();
    assert.ok(speed > 5_000_000, `${speed}`);
  });

  it("asks for the top quality again as soon as the line carries it", () => {
    const lesson = reopenLesson();
    lesson.fromCache();
    lesson.arrives(1080, steady(1_000_000));
    assert.equal(lesson.switches.at(-1), 360);
    lesson.hold(1.5);
    for (let piece = 0; piece < 5; piece += 1) {
      lesson.arrivesAtOnce(360, 40_000_000);
    }
    assert.equal(lesson.switches.at(-1), 1080);
  });

  it("does not take a fast line that is still speeding up for a slow one", () => {
    const lesson = reopenLesson();
    lesson.fromCache();
    lesson.arrives(
      1080,
      [0.6, 0.9, 1.3, 2, 3, 4.5, 7, 10, 15, 20].map((mbit) => mbit * 1e6),
    );
    assert.ok(!lesson.switches.some((height) => height < 1080));
  });

  it("lets the piece finish on a slow line when enough video is held", () => {
    const lesson = reopenLesson({ held: 12 });
    lesson.fromCache();
    lesson.arrives(1080, steady(1_500_000, 45));
    assert.deepEqual(lesson.switches, [1080]);
  });

  it("gives the piece up at once at 2x, where the video held lasts half as long", () => {
    const fromStart = reopenLesson({ held: 12, rate: 2 });
    fromStart.fromCache();
    // Late, it would already have waited for most of the piece.
    assert.ok(fromStart.arrives(1080, steady(1_500_000, 45)) < 8);
    assert.ok(fromStart.switches.at(-1)! < 1080);

    const changed = reopenLesson({ held: 12 });
    changed.playAt(2);
    changed.fromCache();
    assert.ok(changed.arrives(1080, steady(1_500_000, 45)) < 8);
    assert.deepEqual(changed.switches, fromStart.switches);
  });

  it("still gives the piece up at 16x, where little held lasts no time", () => {
    const lesson = reopenLesson({ held: 14, rate: 16 });
    lesson.fromCache();
    lesson.arrives(1080, steady(1_000_000));
    assert.deepEqual(lesson.switches, [1080, 360]);
  });

  it("counts a piece asked for again from its first byte", () => {
    // 5 s of it had come when the line broke; the rest alone would be in time.
    const lesson = reopenLesson({ held: 11 });
    lesson.fromCache();
    lesson.arrives(1080, steady(1_500_000, 80), 200, 40);
    assert.equal(lesson.switches[0], 1080);
    assert.ok(lesson.switches.at(-1)! < 1080);
  });

  it("remembers the line's real speed, not the cache's", () => {
    const lesson = reopenLesson();
    lesson.fromCache();
    lesson.arrives(1080, steady(1_500_000));
    const speed = lesson.chooser.getBandwidthEstimate();
    assert.ok(speed > 1_400_000 && speed < 1_600_000, `${speed}`);
  });

  it("starts anew with the next lesson", () => {
    const lesson = reopenLesson();
    lesson.fromCache();
    lesson.arrives(1080, steady(1_000_000));
    const before = lesson.switches.length;
    const corrected = lesson.chooser.getBandwidthEstimate();
    lesson.chooser.setMediaElement({
      currentTime: 0,
      buffered: { length: 1, start: () => 0, end: () => 4 },
      addEventListener() {},
      removeEventListener() {},
    });
    assert.ok(lesson.chooser.getBandwidthEstimate() > corrected * 1.5);
    lesson.arrives(1080, steady(1_000_000, 8));
    assert.equal(lesson.switches.length, before);
  });

  it("never moves a quality picked by hand", () => {
    const lesson = reopenLesson({ automatic: false });
    lesson.fromCache();
    lesson.arrives(1080, steady(1_000_000));
    assert.deepEqual(lesson.switches, []);
  });
});
