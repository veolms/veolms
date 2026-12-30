/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it, mock, type TestContext } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import {
  measuredShakaBandwidth,
  noteAssumedShakaBandwidthEstimate,
  PREFERRED_QUALITY_START_BANDWIDTH,
  type ShakaResponseFilterLike,
} from "../shaka-internal";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
} from "./fakePlayback";

const AV1_PER_HEIGHT = ["av01.0.01M.08", "av01.0.05M.08", "av01.0.08M.08"];

/** A lesson playing in the stand-in player, a minute of it loaded. */
async function playing(
  t: TestContext,
  options: {
    line: number;
    streaming?: Record<string, unknown>;
    /** Full codec strings of 360p, 720p and 1080p; one per height as AV1. */
    codecs?: string[];
    /** The height playing; picked by hand unless `picked` is false. */
    height?: number;
    picked?: boolean;
    /** Shaka's keeper of Auto's list is in this build (it is, in ours). */
    listKeeper?: boolean;
    /** Shaka tells its filters which requests are segments. */
    segments?: boolean;
  },
) {
  installFakeElementClasses();
  const fake = createFakeShaka();
  const tracks = [360, 720, 1080].map((height, index) => ({
    id: index + 1,
    height,
    bandwidth: [400_000, 1_500_000, 3_000_000][index]!,
    videoCodec: (options.codecs ?? AV1_PER_HEIGHT)[index]!,
    active: height === (options.picked === false ? options.height : 1080),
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
  if (options.segments) {
    Object.assign(runtime, {
      net: { NetworkingEngine: { RequestType: { SEGMENT: 1 } } },
    });
  }
  const engine = new ShakaVideoEngine({ runtimeLoader: fake.runtimeLoader() });
  const controller = new PlayerController(engine);
  t.after(() => controller.destroy());
  const media = new FakeMedia();
  Object.assign(media, {
    buffered: { length: 1, start: () => 0, end: () => 60 },
  });
  await controller.attachMedia(media.asVideo());
  const answered = new Set<ShakaResponseFilterLike>();
  Object.assign(fake.players.at(-1)!.networking, {
    registerResponseFilter: (filter: ShakaResponseFilterLike) =>
      answered.add(filter),
  });
  await controller.load({
    source: {
      id: "lesson-1",
      src: "https://x.test/1.mpd",
      streaming: options.streaming,
    },
  });
  const player = fake.players.at(-1)!;
  /** Picks and settings in the order the player got them. */
  const calls: string[] = [];
  Object.assign(player, {
    getStats: () => ({ estimatedBandwidth: options.line }),
    selectVariantTrack: (
      track: (typeof tracks)[number],
      clear?: boolean,
      margin?: number,
    ) => {
      // Kept: what is loaded plays on to a cut ahead of the playhead.
      const kept = clear === true && (margin ?? 0) >= 1.5;
      calls.push(`pick ${track.height} ${kept ? "kept" : "cut"}`);
      for (const item of tracks) item.active = item === track;
    },
    configure: (config: { abr?: { enabled?: boolean } }) => {
      if (config.abr?.enabled !== undefined) {
        calls.push(`auto ${config.abr.enabled ? "on" : "off"}`);
      }
      return true;
    },
  });
  if (options.picked !== false) {
    const height = options.height ?? 360;
    const low = engine
      .getQualities()
      .find((quality) => quality.height === height);
    assert.ok(low, `the stand-in lesson has no ${height}p`);
    engine.selectQuality(low.id);
  }
  calls.length = 0;
  /** A segment arrived, as Shaka tells its response filters. */
  const arrive = (uri: string, type: "audio" | "video") => {
    for (const filter of answered) {
      void filter(
        1,
        // Another server answered it: the browser lists what was asked for.
        { uri: `${uri}#moved`, originalUri: uri, data: new ArrayBuffer(0) },
        { stream: { type } },
      );
    }
  };
  return { engine, calls, player, arrive };
}

describe("Auto chosen again after a quality picked by hand", () => {
  it("moves to what the line carries, keeping what is loaded up to the cut", async (t) => {
    const { engine, calls } = await playing(t, { line: 20_000_000 });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["pick 1080 kept", "auto on"]);
  });

  it("moves to a lower height when that is what Shaka takes on this line", async (t) => {
    // Shaka keeps a quality up to 0.95 of the line: 720p (1.5 Mbit/s) here.
    const { engine, calls } = await playing(t, { line: 3_000_000 });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["pick 720 kept", "auto on"]);
  });

  it("only turns Auto on when what Shaka takes has no room to spare", async (t) => {
    // Shaka takes 1080p (3 Mbit/s) at once; cutting for 720p would be undone.
    const { engine, calls } = await playing(t, { line: 4_000_000 });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("only turns Auto on when that room is missing at the speed played", async (t) => {
    const { engine, calls } = await playing(t, { line: 8_000_000 });
    engine.setPlaybackRate(2);
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("stays under a height the lesson is held to", async (t) => {
    const { engine, calls } = await playing(t, {
      line: 20_000_000,
      streaming: { abrRestrictions: { maxHeight: 720 } },
    });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["pick 720 kept", "auto on"]);
  });

  it("only turns Auto on, on a poor line", async (t) => {
    const { engine, calls } = await playing(t, { line: 500_000 });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("only turns Auto on while the browser is offline", async (t) => {
    const { engine, calls } = await playing(t, { line: 20_000_000 });
    const real = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: false },
      configurable: true,
    });
    t.after(() => {
      if (real) Object.defineProperty(globalThis, "navigator", real);
    });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("only turns Auto on from the start value of a picked quality", async (t) => {
    const { engine, calls } = await playing(t, {
      line: PREFERRED_QUALITY_START_BANDWIDTH,
    });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("only turns Auto on for a height held from the device", async (t) => {
    const { engine, calls } = await playing(t, {
      line: 20_000_000,
      streaming: { holdVideoHeight: 360 },
      height: 360,
      picked: false,
    });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("only turns Auto on for a prepared lesson before its first frame", async (t) => {
    const { engine, calls, player } = await playing(t, {
      line: 20_000_000,
      height: 360,
      picked: false,
    });
    // A prepared lesson keeps its quality until the first frame: Auto is
    // off in Shaka, and nobody picked anything.
    player.listeners.get("abrstatuschanged")?.({ newStatus: false });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("only turns Auto on when it was on Auto already", async (t) => {
    const { engine, calls } = await playing(t, { line: 20_000_000 });
    engine.enableAutoQuality();
    calls.length = 0;
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("only turns Auto on where every height has one codec string, as today", async (t) => {
    const { engine, calls } = await playing(t, {
      line: 20_000_000,
      codecs: ["avc1.640028", "avc1.640028", "avc1.640028"],
    });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("moves for H.264 heights with their own strings, stuck before as AV1 was", async (t) => {
    const { engine, calls } = await playing(t, {
      line: 20_000_000,
      codecs: ["avc1.64001e", "avc1.64001f", "avc1.640028"],
    });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["pick 1080 kept", "auto on"]);
  });

  it("only turns Auto on when the picked quality was given up for waiting", async (t) => {
    const { engine, calls } = await playing(t, { line: 20_000_000 });
    engine.enableAutoQuality({ fallback: true });
    assert.deepEqual(calls, ["auto on"]);
  });

  it("only turns Auto on where Shaka's list stays narrow: no keeper in the build", async (t) => {
    const { engine, calls } = await playing(t, {
      line: 20_000_000,
      listKeeper: false,
    });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("only turns Auto on with the switch off, as before", async (t) => {
    const { engine, calls } = await playing(t, {
      line: 20_000_000,
      streaming: { autoKeepsAllQualities: false },
    });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });
});

describe("what Shaka measured of the line", () => {
  const player = (estimatedBandwidth: number) => ({
    getStats: () => ({ estimatedBandwidth }),
  });

  it("is its estimate", () => {
    assert.equal(measuredShakaBandwidth(player(4_000_000)), 4_000_000);
  });

  it("is nothing while the estimate is one the player assumed itself", () => {
    const started = player(3_200_000);
    noteAssumedShakaBandwidthEstimate(started, 3_200_000);
    assert.equal(measuredShakaBandwidth(started), null);
  });

  it("is nothing at the start value of a picked quality", () => {
    assert.equal(
      measuredShakaBandwidth(player(PREFERRED_QUALITY_START_BANDWIDTH)),
      null,
    );
  });
});

describe("a quality picked by hand while the video waits for data", () => {
  /** Whether 1080p (3 Mbit/s) is still picked after `seconds` of waiting. */
  async function pickedAfterWaiting(
    t: TestContext,
    seconds: number,
    pieces: { endedAgoMs: number; tookMs: number; sound?: boolean }[],
    speed = 1,
  ) {
    const { engine, arrive } = await playing(t, {
      line: 20_000_000,
      height: 1080,
      segments: true,
    });
    engine.setPlaybackRate(speed);
    // Nothing in the address says which is which.
    const address = (index: number) => `https://x.test/v/a/seg-${index}.m4s`;
    pieces.forEach(({ sound }, index) =>
      arrive(address(index), sound ? "audio" : "video"),
    );
    const now = performance.now();
    const listed = mock.method(performance, "getEntriesByType", () =>
      pieces.map(({ endedAgoMs, tookMs, sound }, index) => {
        const end = now + 100_000 - endedAgoMs;
        return {
          name: address(index),
          requestStart: end - tookMs,
          responseStart: end - tookMs,
          responseEnd: end,
          encodedBodySize: sound ? 72_000 : 1_000_000,
          transferSize: 1_000_300,
        };
      }),
    );
    const clock = mock.method(performance, "now", () => now + 100_000);
    t.after(() => {
      listed.mock.restore();
      clock.mock.restore();
    });
    const inside = engine as unknown as {
      chosenQualityCannotKeepUp(
        media: { seeking: boolean; readyState: number },
        playRequested: boolean,
        ahead: number,
        now: number,
      ): boolean;
    };
    for (let second = 1; second <= seconds; second += 1) {
      inside.chosenQualityCannotKeepUp(
        { seeking: false, readyState: 2 },
        true,
        0,
        second * 1_000,
      );
    }
    return !engine.getSnapshot().autoQuality;
  }

  it("is given up when the line fell: fast pieces from before do not count", async (t) => {
    const before = [70_000, 60_000, 50_000, 40_000].map((endedAgoMs) => ({
      endedAgoMs,
      tookMs: 200,
    }));
    assert.equal(await pickedAfterWaiting(t, 12, before), false);
  });

  it("stays at 16x on a fast line", async (t) => {
    const pieces = [9_000, 6_000, 3_000].map((endedAgoMs) => ({
      endedAgoMs,
      tookMs: 400,
    }));
    assert.equal(await pickedAfterWaiting(t, 60, pieces, 16), true);
  });

  it("stays at 16x on a fast line with more sound than picture among the pieces", async (t) => {
    const pieces = [true, false, true, true, false, true].map(
      (sound, index) => ({
        endedAgoMs: 9_000 - index * 1_000,
        tookMs: 500,
        sound,
      }),
    );
    assert.equal(await pickedAfterWaiting(t, 60, pieces, 16), true);
  });
});
