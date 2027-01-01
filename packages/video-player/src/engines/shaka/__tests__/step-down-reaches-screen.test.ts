/// <reference types="node" />
/**
 * A step down of automatic quality on a computer that cannot keep up, as the
 * real engine does it: on the stand-in player, with Shaka's own chooser
 * answering a changed limit the way `Player.configure` has it answer.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it, mock, type TestContext } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import {
  AutoQualityPressureController,
  STEP_UP_CLEAN_TICKS,
} from "../autoQualityAdaptation";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
} from "./fakePlayback";

// Shaka's own build loads with the page's names on the global object; the
// engine under test gets the stand-in page back.
const globals = globalThis as unknown as Record<string, unknown>;
const page = globals.window;
globals.window = globalThis;
globals.self ??= globalThis;
const shaka = createRequire(import.meta.url)("shaka-player") as {
  util: {
    PlayerConfiguration: {
      createDefault(): { abr: { restrictions: Record<string, unknown> } };
    };
  };
  abr: {
    SimpleAbrManager: new () => {
      init(onSwitch: (variant: { id: number }) => void): void;
      configure(abr: Record<string, unknown>): void;
      setVariants(variants: unknown[], lowLatency: boolean): void;
      enable(): void;
      stop(): void;
    };
  };
};
globals.window = page;

const BITRATES = [400_000, 1_500_000, 3_000_000];
/** Seconds ahead of the playhead in `watchCleanly`. */
const LOADED_WHILE_WATCHING = 30;

type Abr = { enabled?: boolean; restrictions?: { maxHeight?: number } };

/**
 * A lesson on Auto in the stand-in player, 1080p playing and a minute of it
 * loaded, on a line Shaka measured at `line` bits per second.
 */
async function watching(
  t: TestContext,
  options: {
    line: number | null;
    streaming?: Record<string, unknown>;
    listKeeper?: boolean;
    /** Seconds of video loaded from the start; a minute unless given. */
    loaded?: number;
    /** The playhead, and how long the lesson's segments are. */
    at?: number;
    segmentSeconds?: number;
    /** One codec string for every height, as most H.264 lessons have. */
    codec?: string;
  },
) {
  installFakeElementClasses();
  (globals.document as Record<string, unknown>).visibilityState = "visible";
  const fake = createFakeShaka();
  const tracks = [360, 720, 1080].map((height, index) => ({
    id: index + 1,
    height,
    bandwidth: BITRATES[index]!,
    videoCodec:
      options.codec ??
      ["av01.0.01M.08", "av01.0.05M.08", "av01.0.08M.08"][index]!,
    active: height === 1080,
  }));
  fake.tracks.push(...tracks);
  const runtime = (await fake.runtimeLoader()()) as unknown as {
    util: Record<string, unknown>;
  };
  if (options.listKeeper !== false) {
    runtime.util.PlayerConfiguration = {
      createDefault: () => ({
        adaptationSetCriteriaFactory: () => ({ configure() {}, create() {} }),
      }),
    };
  }
  const engine = new ShakaVideoEngine({ runtimeLoader: fake.runtimeLoader() });
  const controller = new PlayerController(engine);
  const media = new FakeMedia();
  Object.assign(media, {
    currentTime: options.at ?? 0,
    buffered: { length: 1, start: () => 0, end: () => options.loaded ?? 60 },
  });
  await controller.attachMedia(media.asVideo());
  await controller.load({
    source: {
      id: "lesson-1",
      src: "https://x.test/1.mpd",
      streaming: options.streaming,
    },
  });

  /** What the player was told and what Shaka did about it, in order. */
  const calls: string[] = [];
  const chooser = new shaka.abr.SimpleAbrManager();
  t.after(() => {
    chooser.stop();
    controller.destroy();
  });
  // Segments every `segmentSeconds` from 0, the way Shaka's index answers.
  const length = options.segmentSeconds;
  const segmentIndex = length
    ? {
        find: (time: number) => Math.floor(time / length),
        get: (position: number) => ({
          startTime: position * length,
          endTime: (position + 1) * length,
        }),
      }
    : null;
  const manifest = {
    variants: tracks.map((track) => ({
      id: track.id,
      video: { segmentIndex: track.active ? segmentIndex : null },
    })),
  };
  chooser.init((variant) => {
    const taken = tracks.find((track) => track.id === variant.id)!;
    if (taken.active) return;
    calls.push(`Shaka takes ${taken.height}`);
    for (const track of tracks) track.active = track === taken;
    // lib/media/streaming_engine.js `switchInternal_`: the index of the
    // stream left is released, the new stream's is built at its next update.
    for (const item of manifest.variants) item.video.segmentIndex = null;
  });
  chooser.setVariants(
    tracks.map((track) => ({
      id: track.id,
      bandwidth: track.bandwidth,
      disabledUntilTime: 0,
      allowedByApplication: true,
      allowedByKeySystem: true,
      audio: null,
      video: {
        height: track.height,
        width: Math.round((track.height * 16) / 9),
        codecs: track.videoCodec,
      },
    })),
    false,
  );
  const defaults = shaka.util.PlayerConfiguration.createDefault().abr;
  Object.assign(fake.players.at(-1)!, {
    getStats: () => (options.line ? { estimatedBandwidth: options.line } : {}),
    getManifest: () => manifest,
    // As lib/player.js `applyConfig_`: the chooser gets the new settings and
    // is enabled again, which has it choose at once.
    configure: (config: { abr?: Abr }) => {
      if (!config.abr) return true;
      const limit = config.abr.restrictions?.maxHeight;
      calls.push(`limit ${limit && Number.isFinite(limit) ? limit : "none"}`);
      chooser.configure({
        ...defaults,
        ...config.abr,
        restrictions: { ...defaults.restrictions, ...config.abr.restrictions },
        defaultBandwidthEstimate: options.line ?? 1_000_000,
        useNetworkInformation: false,
        droppedFrames: false,
      });
      if (config.abr.enabled) chooser.enable();
      return true;
    },
    selectVariantTrack: (
      track: (typeof tracks)[number],
      clear?: boolean,
      margin?: number,
    ) => {
      calls.push(
        clear
          ? `cut for ${track.height}, ${(margin ?? 0).toFixed(2)}s kept`
          : `pick ${track.height}`,
      );
      for (const item of tracks) item.active = item === track;
    },
  });

  const inside = engine as unknown as {
    shouldEmitPlaybackStrain(report: object): boolean;
    evaluateAutoPressureAndAdapt(
      media: HTMLVideoElement,
      frames: { totalVideoFrames: number; droppedVideoFrames: number },
      playRequested: boolean,
      ahead: number,
      now: number,
    ): boolean;
  };
  // Past the wait every step down asks for.
  let clock = Date.now() + 15_000;
  let frames = 0;
  let dropped = 0;
  return {
    engine,
    media,
    calls,
    /** The computer cannot keep up; true when the learner is to be told. */
    strain: () => inside.shouldEmitPlaybackStrain({}),
    /** Watches `seconds` with the picture behind the sound; the limits set. */
    watchLagging(seconds: number): string[] {
      const before = calls.length;
      for (let second = 1; second <= seconds; second += 1) {
        clock += 1_000;
        frames += 30;
        dropped += 15;
        media.currentTime += 1;
        inside.evaluateAutoPressureAndAdapt(
          media.asVideo(),
          { totalVideoFrames: frames, droppedVideoFrames: dropped },
          true,
          LOADED_WHILE_WATCHING,
          clock,
        );
      }
      return calls.slice(before).filter((call) => call.startsWith("limit"));
    },
    /** Seconds watched without strain, until the player does something. */
    watchCleanly(seconds: number): number {
      const before = calls.length;
      for (let second = 1; second <= seconds; second += 1) {
        clock += 1_000;
        frames += 30;
        media.currentTime += 1;
        inside.evaluateAutoPressureAndAdapt(
          media.asVideo(),
          { totalVideoFrames: frames, droppedVideoFrames: dropped },
          true,
          LOADED_WHILE_WATCHING,
          clock,
        );
        if (calls.length > before) return second;
      }
      return seconds;
    },
  };
}

function offline(t: TestContext): () => void {
  const real = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    value: { onLine: false },
    configurable: true,
  });
  const online = () => {
    if (real) Object.defineProperty(globalThis, "navigator", real);
  };
  t.after(online);
  return online;
}

describe("a step down of automatic quality", () => {
  it("reaches the screen at normal speed: the taller picture loaded ahead is cut", async (t) => {
    const { calls, strain } = await watching(t, { line: 20_000_000 });
    const hold = mock.method(
      AutoQualityPressureController.prototype,
      "holdReadings",
    );
    t.after(() => hold.mock.restore());
    assert.equal(strain(), false);
    // 1.5s for the request and a quarter more than the 0.6s the first 8s
    // piece of 720p takes on this line.
    assert.deepEqual(calls, [
      "limit 720",
      "Shaka takes 720",
      "cut for 720, 2.25s kept",
    ]);
    // Readings wait for the playhead to pass what was kept.
    assert.deepEqual(hold.mock.calls[0]?.arguments, [0, 2.25]);
  });

  it("is cut at a segment start, though Shaka drops the playing variant's index with the limit", async (t) => {
    // At 5s with 2.25s to keep, the first start of 6s segments is 12s.
    const { calls, strain } = await watching(t, {
      line: 20_000_000,
      at: 5,
      segmentSeconds: 6,
    });
    strain();
    assert.deepEqual(calls, [
      "limit 720",
      "Shaka takes 720",
      "cut for 720, 7.10s kept",
    ]);
  });

  it("only lowers the limit when less is loaded than would be kept", async (t) => {
    const { calls, strain } = await watching(t, {
      line: 20_000_000,
      loaded: 2,
    });
    const hold = mock.method(
      AutoQualityPressureController.prototype,
      "holdReadings",
    );
    t.after(() => hold.mock.restore());
    strain();
    assert.deepEqual(calls, ["limit 720", "Shaka takes 720"]);
    // The taller picture plays to the end of what is loaded, unjudged.
    const [from, to] = hold.mock.calls[0]?.arguments ?? [];
    assert.equal((to ?? 0) - (from ?? 0), 2);
  });

  for (const [what, transferSize, cut] of [
    ["fetched from the network just now", 500_300, true],
    ["read from the browser's cache", 0, false],
  ] as const) {
    it(`${cut ? "is cut" : "is not cut"} on Shaka's poor estimate when pieces ${what} came fast`, async (t) => {
      const { calls, strain } = await watching(t, { line: 1_600_000 });
      // 500 KB in 0.2s: 20 Mbit/s.
      // Timed from the page's start, which is this test run's: never before it.
      const end = performance.now() + 1_000;
      const pieces = mock.method(performance, "getEntriesByType", () => [
        {
          name: "https://x.test/v/720/seg-7.m4s",
          requestStart: end - 300,
          responseStart: end - 200,
          responseEnd: end,
          encodedBodySize: 500_000,
          transferSize,
        },
      ]);
      t.after(() => pieces.mock.restore());
      strain();
      assert.deepEqual(
        calls,
        cut
          ? ["limit 720", "Shaka takes 720", "cut for 720, 2.25s kept"]
          : ["limit 720", "Shaka takes 720"],
      );
    });
  }

  it("keeps as much again at double speed, where it plays out twice as fast", async (t) => {
    const { engine, calls, strain } = await watching(t, { line: 20_000_000 });
    engine.setPlaybackRate(2);
    strain();
    assert.deepEqual(calls.at(-1), "cut for 720, 4.50s kept");
  });

  it("only lowers the limit on a line too poor to bring the lower picture in time", async (t) => {
    // 720p (1.5 Mbit/s) is what Shaka takes on 1.6 Mbit/s, and an 8s piece
    // of it takes 7.5s to come: longer than can be kept waiting for.
    const { engine, calls, strain } = await watching(t, { line: 1_600_000 });
    strain();
    assert.deepEqual(calls, ["limit 720", "Shaka takes 720"]);
    // 360p (0.4 Mbit/s) comes in 2s: 4s kept, twice that at double speed.
    engine.setPlaybackRate(2);
    strain();
    assert.deepEqual(calls.slice(2), [
      "limit 360",
      "Shaka takes 360",
      "cut for 360, 8.00s kept",
    ]);
  });

  it("only lowers the limit while Shaka has measured nothing of the line", async (t) => {
    const { engine, calls, strain } = await watching(t, { line: null });
    engine.setPlaybackRate(2);
    strain();
    assert.deepEqual(calls, ["limit 720", "Shaka takes 360"]);
  });

  it("only lowers the limit while the browser is offline", async (t) => {
    const { calls, strain } = await watching(t, { line: 20_000_000 });
    offline(t);
    const marks = mock.method(performance, "mark");
    t.after(() => marks.mock.restore());
    strain();
    assert.deepEqual(calls, ["limit 720", "Shaka takes 720"]);
    // Seen in the page: why the taller picture loaded ahead was left.
    const kept = marks.mock.calls.find(
      (call) => call.arguments[0] === "veo:auto-quality-step-down-buffer-kept",
    );
    assert.deepEqual(kept?.arguments[1], {
      detail: { toHeight: 720, why: "line-down" },
    });
  });

  for (const [what, options] of [
    ["with the switch off", { streaming: { stepDownReachesScreen: false } }],
    ["where Auto would be left at one height", { listKeeper: false }],
    [
      "where Auto is left at one height by its switch",
      { streaming: { autoKeepsAllQualities: false } },
    ],
  ] as const) {
    it(`cuts only above normal speed, as before, ${what}`, async (t) => {
      const { engine, calls, strain } = await watching(t, {
        line: 20_000_000,
        ...options,
      });
      const hold = mock.method(
        AutoQualityPressureController.prototype,
        "holdReadings",
      );
      t.after(() => hold.mock.restore());
      strain();
      assert.deepEqual(calls, ["limit 720", "Shaka takes 720"]);
      engine.setPlaybackRate(2);
      strain();
      assert.deepEqual(calls.slice(2), [
        "limit 360",
        "Shaka takes 360",
        "cut for 360, 1.50s kept",
      ]);
      assert.equal(hold.mock.callCount(), 0);
    });
  }

  it("cuts at a segment start above normal speed too, with the switch off", async (t) => {
    const { engine, calls, strain } = await watching(t, {
      line: 20_000_000,
      streaming: { stepDownReachesScreen: false },
      at: 5,
      segmentSeconds: 6,
    });
    engine.setPlaybackRate(2);
    strain();
    assert.equal(calls.at(-1), "cut for 720, 7.10s kept");
  });

  it("leaves a quality picked by hand alone", async (t) => {
    const { engine, calls, strain } = await watching(t, { line: 20_000_000 });
    const picked = engine.getQualities().find((item) => item.height === 1080);
    engine.selectQuality(picked!.id);
    calls.length = 0;
    strain();
    assert.deepEqual(calls, []);
  });
});

describe("the limit of automatic quality after two clean minutes", () => {
  it("goes up a step, and Shaka takes the taller picture after what is loaded", async (t) => {
    const { calls, strain, watchCleanly } = await watching(t, {
      line: 20_000_000,
    });
    strain();
    strain();
    assert.equal(calls.at(-1), "cut for 360, 1.70s kept");
    calls.length = 0;
    // The first second is still the picture kept before the cut.
    assert.equal(
      watchCleanly(2 * STEP_UP_CLEAN_TICKS),
      STEP_UP_CLEAN_TICKS + 1,
      "the second the limit went up",
    );
    assert.deepEqual(calls, ["limit 720", "Shaka takes 720"]);
    calls.length = 0;
    // What was loaded at the first raise plays out before a second counts.
    assert.equal(
      watchCleanly(3 * STEP_UP_CLEAN_TICKS),
      STEP_UP_CLEAN_TICKS + LOADED_WHILE_WATCHING - 1,
    );
    assert.deepEqual(calls, ["limit none", "Shaka takes 1080"]);
  });

  it("stays down with the switch off, as before", async (t) => {
    const { calls, strain, watchCleanly } = await watching(t, {
      line: 20_000_000,
      streaming: { stepDownReachesScreen: false },
    });
    strain();
    calls.length = 0;
    watchCleanly(2 * STEP_UP_CLEAN_TICKS);
    assert.deepEqual(calls, []);
  });
});

describe("the limit of automatic quality when the speed goes up", () => {
  /** Lowered to 720p offline: the minute of 1080p loaded was left. */
  async function lowered(
    t: TestContext,
    options: Partial<Parameters<typeof watching>[1]> = {},
  ) {
    const lesson = await watching(t, { line: 20_000_000, ...options });
    const online = offline(t);
    lesson.strain();
    online();
    assert.deepEqual(lesson.calls, ["limit 720", "Shaka takes 720"]);
    lesson.calls.length = 0;
    return lesson;
  }

  it("cuts the taller picture still loaded, with what the new speed needs kept", async (t) => {
    const { engine, calls } = await lowered(t);
    engine.setPlaybackRate(2);
    assert.deepEqual(calls, ["limit 720", "cut for 720, 4.50s kept"]);
  });

  it("cuts a taller picture on screen that no step down left there", async (t) => {
    const { engine, media, calls } = await lowered(t);
    // Past all that was loaded then.
    media.currentTime = 100;
    Object.assign(media, {
      videoHeight: 1080,
      buffered: { length: 1, start: () => 90, end: () => 160 },
    });
    engine.setPlaybackRate(2);
    assert.deepEqual(calls, ["limit 720", "cut for 720, 4.50s kept"]);
  });

  it("does not cut again when the lower picture already follows", async (t) => {
    const { engine, media, calls, strain } = await watching(t, {
      line: 20_000_000,
    });
    strain();
    assert.equal(calls.at(-1), "cut for 720, 2.25s kept");
    calls.length = 0;
    // The last of the taller picture is on screen.
    Object.assign(media, { videoHeight: 1080, currentTime: 1 });
    engine.setPlaybackRate(2);
    assert.deepEqual(
      calls.filter((call) => call.startsWith("cut")),
      [],
    );
    // And nothing at all once it is gone.
    calls.length = 0;
    Object.assign(media, { videoHeight: 720, currentTime: 10 });
    engine.setPlaybackRate(3);
    assert.deepEqual(calls, []);
  });

  it("knows nothing of what is loaded after a seek to a place not loaded", async (t) => {
    const { engine, media, calls } = await lowered(t);
    Object.assign(media, { videoHeight: 720, currentTime: 50 });
    media.buffered = { length: 0 };
    media.dispatchEvent(new Event("seeking"));
    Object.assign(media, {
      buffered: { length: 1, start: () => 50, end: () => 110 },
    });
    engine.setPlaybackRate(2);
    assert.deepEqual(calls, []);
  });

  for (const [what, streaming] of [
    ["with the switch off", { stepDownReachesScreen: false }],
    [
      "where Auto would be left at one height",
      { autoKeepsAllQualities: false },
    ],
  ] as const) {
    it(`leaves the buffer, as before, ${what}`, async (t) => {
      const { engine, calls } = await lowered(t, { streaming });
      engine.setPlaybackRate(2);
      assert.deepEqual(calls, []);
    });
  }

  it("leaves the buffer when the speed goes down, or no limit was lowered", async (t) => {
    const down = await lowered(t);
    down.engine.setPlaybackRate(0.9);
    // The limit goes, as before.
    assert.deepEqual(down.calls, ["limit none", "Shaka takes 1080"]);

    const free = await watching(t, { line: 20_000_000 });
    free.engine.setPlaybackRate(2);
    assert.deepEqual(free.calls, []);
  });

  it("leaves a quality picked by hand alone", async (t) => {
    const { engine, media, calls } = await lowered(t);
    const picked = engine.getQualities().find((item) => item.height === 1080);
    engine.selectQuality(picked!.id);
    Object.assign(media, { videoHeight: 1080 });
    calls.length = 0;
    engine.setPlaybackRate(2);
    assert.deepEqual(calls, []);
  });
});

describe("the notice about a struggling device", () => {
  it("waits while a taller picture than the lowest is on screen, and brings that down", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { media, calls, strain, watchCleanly } = await watching(t, {
      line: 20_000_000,
      codec: "avc1.640029",
    });
    const online = offline(t);
    strain();
    strain();
    online();
    assert.deepEqual(calls.slice(-2), ["limit 360", "Shaka takes 360"]);
    calls.length = 0;
    t.mock.timers.tick(60_000);

    // The minute of 1080p loaded before still plays.
    Object.assign(media, { videoHeight: 1080 });
    assert.equal(strain(), false);
    assert.deepEqual(calls, ["limit 360", "cut for 360, 1.70s kept"]);

    watchCleanly(5);
    t.mock.timers.tick(60_000);
    Object.assign(media, { videoHeight: 360 });
    assert.equal(strain(), true);
  });
});

describe("the taller picture left where the buffer could not be cut", () => {
  for (const [what, line, down] of [
    ["with the line down", 20_000_000, true],
    ["on a poor line", 1_600_000, false],
  ] as const) {
    it(`does not lower the limit again while it plays, ${what}`, async (t) => {
      const { calls, strain, watchLagging } = await watching(t, { line });
      const online = down ? offline(t) : null;
      strain();
      online?.();
      assert.equal(calls[0], "limit 720");
      assert.ok(!calls.some((call) => call.startsWith("cut")));
      // A minute of it was loaded.
      assert.deepEqual(watchLagging(59), []);
      // A computer that lags on the lower picture too still comes down.
      assert.deepEqual(watchLagging(5), ["limit 360"]);
    });
  }

  it("is waited for with nothing measured of the line", async (t) => {
    const { strain } = await watching(t, { line: null });
    const hold = mock.method(
      AutoQualityPressureController.prototype,
      "holdReadings",
    );
    t.after(() => hold.mock.restore());
    strain();
    assert.deepEqual(hold.mock.calls[0]?.arguments, [0, 60]);
  });

  it("is no longer waited for after a seek to a place not loaded", async (t) => {
    const { media, strain, watchLagging } = await watching(t, {
      line: 1_600_000,
    });
    strain();
    Object.assign(media, { currentTime: 30, buffered: { length: 0 } });
    media.dispatchEvent(new Event("seeking"));
    assert.deepEqual(watchLagging(5), ["limit 360"]);
  });

  it("is still waited for after a short way back, where it is loaded too", async (t) => {
    const { media, strain, watchLagging } = await watching(t, {
      line: 1_600_000,
    });
    media.currentTime = 20;
    strain();
    media.currentTime = 5;
    media.dispatchEvent(new Event("seeking"));
    assert.deepEqual(watchLagging(10), []);
  });

  it("is no longer waited for once a quality was picked by hand", async (t) => {
    const { engine, strain } = await watching(t, { line: 1_600_000 });
    strain();
    const ended = mock.method(
      AutoQualityPressureController.prototype,
      "endHold",
    );
    t.after(() => ended.mock.restore());
    engine.selectQuality(
      engine.getQualities().find(({ height }) => height === 1080)!.id,
    );
    assert.equal(ended.mock.callCount(), 1);
  });

  it("is no longer waited for once Auto was chosen again", async (t) => {
    const { engine, strain, watchLagging } = await watching(t, {
      line: 1_600_000,
    });
    strain();
    engine.enableAutoQuality();
    assert.deepEqual(watchLagging(5), ["limit 360"]);
  });
});
