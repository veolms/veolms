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
  },
) {
  installFakeElementClasses();
  (globals.document as Record<string, unknown>).visibilityState = "visible";
  const fake = createFakeShaka();
  const tracks = [360, 720, 1080].map((height, index) => ({
    id: index + 1,
    height,
    bandwidth: BITRATES[index]!,
    videoCodec: ["av01.0.01M.08", "av01.0.05M.08", "av01.0.08M.08"][index]!,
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
    buffered: { length: 1, start: () => 0, end: () => 60 },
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
  chooser.init((variant) => {
    const taken = tracks.find((track) => track.id === variant.id)!;
    if (!taken.active) calls.push(`Shaka takes ${taken.height}`);
    for (const track of tracks) track.active = track === taken;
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
  return {
    engine,
    calls,
    /** The computer cannot keep up; true when the learner is to be told. */
    strain: () => inside.shouldEmitPlaybackStrain({}),
    /** Seconds watched without strain, until the player does something. */
    watchCleanly(seconds: number): number {
      const before = calls.length;
      for (let second = 1; second <= seconds; second += 1) {
        clock += 1_000;
        frames += 30;
        media.currentTime += 1;
        inside.evaluateAutoPressureAndAdapt(
          media.asVideo(),
          { totalVideoFrames: frames, droppedVideoFrames: 0 },
          true,
          30,
          clock,
        );
        if (calls.length > before) return second;
      }
      return seconds;
    },
  };
}

function offline(t: TestContext): void {
  const real = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    value: { onLine: false },
    configurable: true,
  });
  t.after(() => {
    if (real) Object.defineProperty(globalThis, "navigator", real);
  });
}

describe("a step down of automatic quality", () => {
  it("reaches the screen at normal speed: the taller picture loaded ahead is cut", async (t) => {
    const { calls, strain } = await watching(t, { line: 20_000_000 });
    const hold = mock.method(
      AutoQualityPressureController.prototype,
      "holdReadingsUntil",
    );
    t.after(() => hold.mock.restore());
    const at = Date.now();
    assert.equal(strain(), false);
    // 1.5s for the request and a quarter more than the 0.6s the first 8s
    // piece of 720p takes on this line.
    assert.deepEqual(calls, [
      "limit 720",
      "Shaka takes 720",
      "cut for 720, 2.25s kept",
    ]);
    // Readings wait for what was kept to play out, and one sample more.
    const until = hold.mock.calls[0]?.arguments[0] as number;
    assert.ok(until >= at + 3_250 && until < at + 3_750, `${until - at}`);
  });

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
    strain();
    assert.deepEqual(calls, ["limit 720", "Shaka takes 720"]);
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
        "holdReadingsUntil",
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
    assert.equal(
      watchCleanly(2 * STEP_UP_CLEAN_TICKS),
      STEP_UP_CLEAN_TICKS,
      "the second the limit went up",
    );
    assert.deepEqual(calls, ["limit 720", "Shaka takes 720"]);
    calls.length = 0;
    assert.equal(watchCleanly(2 * STEP_UP_CLEAN_TICKS), STEP_UP_CLEAN_TICKS);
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
