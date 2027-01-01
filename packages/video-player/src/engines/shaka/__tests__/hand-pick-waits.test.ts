/// <reference types="node" />
/**
 * A quality picked by hand while the video stands still and waits: given up
 * when the line no longer carries it, kept when it does.
 */
import assert from "node:assert/strict";
import { describe, it, mock, type TestContext } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
} from "./fakePlayback";

/** A lesson at 1080p, picked by hand, a minute of it loaded. */
async function playing(t: TestContext) {
  installFakeElementClasses();
  const fake = createFakeShaka();
  fake.tracks.push(
    ...[360, 720, 1080].map((height, index) => ({
      id: index + 1,
      height,
      bandwidth: [400_000, 1_500_000, 3_000_000][index]!,
      videoCodec: ["av01.0.01M.08", "av01.0.05M.08", "av01.0.08M.08"][index]!,
      active: height === 1080,
    })),
  );
  const runtime = await fake.runtimeLoader()();
  Object.assign((runtime as unknown as { util: object }).util, {
    PlayerConfiguration: {
      createDefault: () => ({
        adaptationSetCriteriaFactory: () => ({ configure() {}, create() {} }),
      }),
    },
  });
  // Shaka tells its filters which requests are segments.
  Object.assign(runtime, {
    net: { NetworkingEngine: { RequestType: { SEGMENT: 1 } } },
  });
  const engine = new ShakaVideoEngine({ runtimeLoader: fake.runtimeLoader() });
  const controller = new PlayerController(engine);
  t.after(() => controller.destroy());
  const media = new FakeMedia();
  Object.assign(media, {
    buffered: { length: 1, start: () => 0, end: () => 60 },
  });
  await controller.attachMedia(media.asVideo());
  await controller.load({
    source: { id: "lesson-1", src: "https://x.test/1.mpd" },
  });
  const player = fake.players.at(-1)!;
  Object.assign(player, {
    getStats: () => ({ estimatedBandwidth: 20_000_000 }),
    selectVariantTrack: (picked: { id: number }) => {
      for (const track of fake.tracks) track.active = track.id === picked.id;
    },
  });
  const high = engine.getQualities().find(({ height }) => height === 1080);
  assert.ok(high, "the stand-in lesson has no 1080p");
  engine.selectQuality(high.id);
  /** A segment arrived, as Shaka tells its response filters. */
  const arrive = (uri: string, type: "audio" | "video") => {
    for (const filter of player.networking.responseFilters) {
      void filter(
        1,
        // Another server answered it: the browser lists what was asked for.
        { uri: `${uri}#moved`, originalUri: uri, data: new ArrayBuffer(0) },
        { stream: { type } },
      );
    }
  };
  return { engine, arrive };
}

describe("a quality picked by hand while the video waits for data", () => {
  /** Whether 1080p (3 Mbit/s) is still picked after `seconds` of waiting. */
  async function pickedAfterWaiting(
    t: TestContext,
    seconds: number,
    pieces: { endedAgoMs: number; tookMs: number; sound?: boolean }[],
    speed = 1,
  ) {
    const { engine, arrive } = await playing(t);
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
