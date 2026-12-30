/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import { PREFERRED_QUALITY_START_BANDWIDTH } from "../shaka-internal";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
} from "./fakePlayback";

const lesson = (streaming: Record<string, unknown> = {}) => ({
  id: "lesson-1",
  src: "https://x.test/1.mpd",
  streaming,
});

/** A lesson playing in the stand-in player, 360p picked by hand. */
async function pickedLow(
  t: TestContext,
  options: {
    line: number;
    streaming?: Record<string, unknown>;
    /** Full codec strings of 360p, 720p and 1080p; one per height as AV1. */
    codecs?: [string, string, string];
  },
) {
  installFakeElementClasses();
  const fake = createFakeShaka();
  const tracks = [360, 720, 1080].map((height, index) => ({
    id: index + 1,
    height,
    bandwidth: [400_000, 1_500_000, 3_000_000][index]!,
    videoCodec: (options.codecs ?? [
      "av01.0.01M.08",
      "av01.0.05M.08",
      "av01.0.08M.08",
    ])[index]!,
    active: height === 1080,
  }));
  fake.tracks.push(...tracks);
  const engine = new ShakaVideoEngine({ runtimeLoader: fake.runtimeLoader() });
  const controller = new PlayerController(engine);
  t.after(() => controller.destroy());
  await controller.attachMedia(new FakeMedia().asVideo());
  await controller.load({ source: lesson(options.streaming) });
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
      calls.push(`pick ${track.height} ${String(clear)} ${String(margin)}`);
      for (const item of tracks) item.active = item === track;
    },
    configure: (config: { abr?: { enabled?: boolean } }) => {
      if (config.abr?.enabled !== undefined) {
        calls.push(`auto ${config.abr.enabled ? "on" : "off"}`);
      }
      return true;
    },
  });
  const low = engine.getQualities().find((quality) => quality.height === 360);
  assert.ok(low, "the stand-in lesson has no 360p");
  engine.selectQuality(low.id);
  calls.length = 0;
  return { engine, calls };
}

describe("Auto chosen again after a quality picked by hand", () => {
  it("replaces the lower picture at once with what the line carries", async (t) => {
    const { engine, calls } = await pickedLow(t, { line: 20_000_000 });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["pick 1080 true 0", "auto on"]);
  });

  it("goes only as high as the line carries", async (t) => {
    const { engine, calls } = await pickedLow(t, { line: 2_000_000 });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["pick 720 true 0", "auto on"]);
  });

  it("keeps what is buffered on a poor line", async (t) => {
    const { engine, calls } = await pickedLow(t, { line: 500_000 });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("does not take the start value of a picked quality for the line's speed", async (t) => {
    const { engine, calls } = await pickedLow(t, {
      line: PREFERRED_QUALITY_START_BANDWIDTH,
    });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("leaves the picture to Auto when it was on Auto already", async (t) => {
    const { engine, calls } = await pickedLow(t, { line: 20_000_000 });
    engine.enableAutoQuality();
    calls.length = 0;
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("leaves the buffer as today where every height has one codec string", async (t) => {
    const { engine, calls } = await pickedLow(t, {
      line: 20_000_000,
      codecs: ["avc1.640028", "avc1.640028", "avc1.640028"],
    });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });

  it("replaces it for H.264 heights with their own strings, stuck before as AV1 was", async (t) => {
    const { engine, calls } = await pickedLow(t, {
      line: 20_000_000,
      codecs: ["avc1.64001e", "avc1.64001f", "avc1.640028"],
    });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["pick 1080 true 0", "auto on"]);
  });

  it("replaces nothing when the picked quality was given up for waiting", async (t) => {
    const { engine, calls } = await pickedLow(t, { line: 20_000_000 });
    engine.enableAutoQuality({ fallback: true });
    assert.deepEqual(calls, ["auto on"]);
  });

  it("only turns Auto on with the switch off, as before", async (t) => {
    const { engine, calls } = await pickedLow(t, {
      line: 20_000_000,
      streaming: { autoKeepsAllQualities: false },
    });
    engine.enableAutoQuality();
    assert.deepEqual(calls, ["auto on"]);
  });
});
