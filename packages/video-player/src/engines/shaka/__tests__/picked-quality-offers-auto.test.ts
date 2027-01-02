/// <reference types="node" />
/**
 * A quality picked by hand that the computer cannot keep up with: the
 * learner is offered Auto once a lesson, and nothing changes until they
 * press. Auto then starts below the picked quality.
 */
import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import { PICKED_STRAIN_TICKS } from "../autoQualityAdaptation";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
} from "./fakePlayback";

/** Longer than the wait and the seconds that show a strain is there. */
const LONG = PICKED_STRAIN_TICKS + 10;

async function watching(
  t: TestContext,
  picked: number | null,
  /** The quality kept on the device from an earlier lesson. */
  kept?: number,
) {
  installFakeElementClasses();
  Object.assign(document, {
    visibilityState: "visible",
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  const fake = createFakeShaka();
  const tracks = [360, 720, 1080].map((height, index) => ({
    id: index + 1,
    height,
    bandwidth: [400_000, 1_500_000, 3_000_000][index]!,
    videoCodec: "avc1.640029",
    active: height === 1080,
  }));
  fake.tracks.push(...tracks);
  const engine = new ShakaVideoEngine({ runtimeLoader: fake.runtimeLoader() });
  const controller = new PlayerController(engine);
  controller.activate();
  t.after(() => controller.destroy());
  const media = new FakeMedia();
  await controller.attachMedia(media.asVideo());
  const open = (id: string) =>
    controller.load({
      source: {
        id,
        src: `https://x.test/${id}.mpd`,
        streaming: kept ? { preferredVideoHeight: kept } : undefined,
      },
    });
  await open("lesson-1");

  let limit: number | null = null;
  Object.assign(fake.players.at(-1)!, {
    configure: ({
      abr,
    }: {
      abr?: { restrictions?: { maxHeight?: number } };
    }) => {
      const max = abr?.restrictions?.maxHeight;
      if (abr?.restrictions) limit = max && Number.isFinite(max) ? max : null;
      return true;
    },
    selectVariantTrack: (track: { height: number }) => {
      for (const item of tracks) item.active = item.height === track.height;
    },
  });
  const pick = (height: number) =>
    controller.selectQuality(
      engine.getQualities().find((quality) => quality.height === height)!.id,
    );
  if (picked) pick(picked);

  const inside = engine as unknown as {
    evaluateAutoPressureAndAdapt(...args: unknown[]): boolean;
  };
  let clock = Date.now() + 15_000;
  let frames = 0;
  let dropped = 0;
  const watch = (seconds: number, lost: number, playing = true) => {
    for (let second = 0; second < seconds; second += 1) {
      clock += 1_000;
      if (playing) {
        frames += 30;
        dropped += lost;
        media.currentTime += 1;
      }
      inside.evaluateAutoPressureAndAdapt(
        media,
        { totalVideoFrames: frames, droppedVideoFrames: dropped },
        playing,
        30,
        clock,
      );
    }
  };
  return {
    engine,
    controller,
    open,
    pick,
    limit: () => limit,
    notice: () => controller.getSnapshot().ui.qualityNotice,
    auto: () => controller.getSnapshot().media.autoQuality,
    lag: (seconds: number) => watch(seconds, 15),
    playWell: (seconds: number) => watch(seconds, 0),
    pause: (seconds: number) => watch(seconds, 0, false),
  };
}

describe("a picked quality the computer cannot keep up with", () => {
  it("is said, and stays until the learner presses", async (t) => {
    const { lag, notice, auto, limit } = await watching(t, 1080);
    lag(PICKED_STRAIN_TICKS - 1);
    assert.equal(notice(), null);
    lag(11);
    assert.deepEqual(notice(), { height: 1080 });
    lag(60);
    assert.equal(auto(), false);
    assert.equal(limit(), null);
  });

  it("goes to Auto below it with the press", async (t) => {
    const { controller, lag, notice, auto, limit } = await watching(t, 1080);
    lag(LONG);
    controller.selectQuality(null);
    assert.equal(notice(), null);
    assert.equal(auto(), true);
    assert.equal(limit(), 720);
  });

  it("is not said again in this lesson once put away, but in the next one", async (t) => {
    const { controller, open, pick, lag, notice } = await watching(t, 1080);
    lag(LONG);
    controller.dismissQualityNotice();
    lag(LONG);
    assert.equal(notice(), null);
    await open("lesson-2");
    pick(1080);
    lag(LONG);
    assert.deepEqual(notice(), { height: 1080 });
  });

  it("is no longer said when another quality is picked, and Auto is free then", async (t) => {
    const { controller, pick, lag, notice, limit } = await watching(t, 1080);
    lag(LONG);
    pick(720);
    assert.equal(notice(), null);
    controller.selectQuality(null);
    assert.equal(limit(), null);
  });

  it("is said too when the lesson opened at a quality kept from earlier", async (t) => {
    const { controller, lag, notice, limit } = await watching(t, null, 1080);
    lag(LONG);
    assert.deepEqual(notice(), { height: 1080 });
    controller.selectQuality(null);
    assert.equal(limit(), 720);
  });

  it("leaves Auto free once the picked quality plays well again", async (t) => {
    const { controller, lag, playWell, auto, limit } = await watching(t, 1080);
    lag(LONG);
    playWell(60);
    controller.selectQuality(null);
    assert.equal(auto(), true);
    assert.equal(limit(), null);
  });

  it("leaves Auto free when the line was why the pick was given up", async (t) => {
    const { engine, lag, limit } = await watching(t, 1080);
    lag(LONG);
    engine.enableAutoQuality({ fallback: true });
    assert.equal(limit(), null);
  });

  it("is not said after short bursts or around a pause", async (t) => {
    const { lag, playWell, pause, notice } = await watching(t, 1080);
    for (let round = 0; round < 5; round += 1) {
      lag(10);
      playWell(10);
      lag(10);
      pause(5);
    }
    assert.equal(notice(), null);
  });

  it("is not said at the lowest quality, or on Auto", async (t) => {
    const lowest = await watching(t, 360);
    lowest.lag(LONG);
    assert.equal(lowest.notice(), null);
    const auto = await watching(t, null);
    auto.lag(LONG);
    assert.equal(auto.notice(), null);
  });
});
