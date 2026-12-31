/// <reference types="node" />
/**
 * A lesson starts no higher than this device has shown it can play. A lesson
 * prepared ahead (the page's own, a hovered or next one) was fetched with no
 * regard to that: on a computer whose Auto had been lowered to 720p, and with
 * a quality picked or kept on the device, it was fetched in the tallest one.
 * What is prepared is looked at through Shaka's real quality chooser.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, it } from "node:test";

import type { VideoSource } from "../../../core/types";
import {
  resetVideoCodecChoiceForTests,
  setVideoCodecOverride,
} from "../codec-choice";
import {
  setEarlyShakaPreloadSessionForTests,
  startEarlyShakaPreload,
} from "../shaka-early-preload";
import {
  rememberShakaBandwidthEstimate,
  resetShakaBandwidthEstimateForTests,
} from "../shaka-internal";
import { keepAutoLimit, keptStartHeight, startAutoLimit } from "../start-limit";
import { createFakeShaka, installFakeElementClasses } from "./fakePlayback";

const page = globalThis as unknown as Record<string, unknown>;
page.self ??= globalThis;
// The stand-in page, with what the real Shaka reads as it loads.
Object.assign(page.window as object, { URL, MediaSource: undefined });
const { abr, util } = createRequire(import.meta.url)("shaka-player") as {
  abr: {
    SimpleAbrManager: new () => {
      configure(configuration: unknown): void;
      setVariants(variants: unknown[]): void;
      chooseVariant(): { height: number };
      release(): void;
    };
  };
  util: {
    PlayerConfiguration: { createDefault(): { abr: { restrictions: object } } };
  };
};

const BOTH = '<MPD><x codecs="avc1.640029"/><x codecs="av01.0.08M.08"/></MPD>';
const H264_ONLY = '<MPD><x codecs="avc1.640029"/></MPD>';
const LADDER = [
  { height: 360, bandwidth: 150_000 },
  { height: 480, bandwidth: 260_000 },
  { height: 720, bandwidth: 550_000 },
  { height: 1080, bandwidth: 1_000_000 },
];
const storage = () => {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
};

beforeEach(() => {
  installFakeElementClasses();
  page.sessionStorage = storage();
  page.localStorage = storage();
  resetVideoCodecChoiceForTests();
  setVideoCodecOverride("av1");
  // Watched before, on a fast line.
  rememberShakaBandwidthEstimate({
    getStats: () => ({ estimatedBandwidth: 10_000_000 }),
  });
});
afterEach(() => {
  setEarlyShakaPreloadSessionForTests(null);
  resetShakaBandwidthEstimateForTests();
  resetVideoCodecChoiceForTests();
  delete page.sessionStorage;
  delete page.localStorage;
});

/** The height the first piece of a lesson prepared ahead is fetched in. */
async function preparedHeight(
  streaming: VideoSource["streaming"] = {},
  inlinedManifest = BOTH,
): Promise<number> {
  setEarlyShakaPreloadSessionForTests(null);
  const fake = createFakeShaka();
  await startEarlyShakaPreload(
    { src: "https://x.test/a/manifest.mpd", inlinedManifest, streaming },
    { runtimeLoader: fake.runtimeLoader() },
  );
  // As Shaka does: each configuration goes over the ones before it.
  const settings = { ...util.PlayerConfiguration.createDefault().abr };
  for (const config of fake.configs) {
    const given = config.abr as { restrictions?: object } | undefined;
    const restrictions = { ...settings.restrictions, ...given?.restrictions };
    Object.assign(settings, given, { restrictions });
  }
  const chooser = new abr.SimpleAbrManager();
  chooser.configure(settings);
  chooser.setVariants(
    LADDER.map((step, id) => ({
      ...step,
      id,
      video: { height: step.height, width: step.height * 2 },
      audio: null,
      allowedByApplication: true,
      allowedByKeySystem: true,
      disabledUntilTime: 0,
    })),
  );
  const { height } = chooser.chooseVariant();
  chooser.release();
  return height;
}

describe("the quality a lesson is prepared ahead in", () => {
  it("is the best the line carries on a device that never strained", async () => {
    assert.equal(await preparedHeight(), 1080);
  });

  it("is within the limit Auto was lowered to, and goes up with it", async () => {
    keepAutoLimit({ codec: "av01", height: 480, rate: 1 });
    assert.equal(await preparedHeight(), 480);
    keepAutoLimit({ codec: "av01", height: 720, rate: 1 });
    assert.equal(await preparedHeight(), 720);
    keepAutoLimit(null);
    assert.equal(await preparedHeight(), 1080);
  });

  it("is not lowered by the other codec's limit, or when the codec is not known", async () => {
    keepAutoLimit({ codec: "av01", height: 720, rate: 1 });
    assert.equal(await preparedHeight({}, H264_ONLY), 1080);
    assert.equal(await preparedHeight({}, ""), 1080);
  });

  it("is not lowered with the switch off, as the player's own start", async () => {
    keepAutoLimit({ codec: "av01", height: 720, rate: 1 });
    assert.equal(await preparedHeight({ stepDownReachesScreen: false }), 1080);
  });

  it("keeps a lower limit of the page's own", async () => {
    keepAutoLimit({ codec: "av01", height: 720, rate: 1 });
    const streaming = { abrRestrictions: { maxHeight: 480 } };
    assert.equal(await preparedHeight(streaming), 480);
  });

  it("is the one kept on the device, not the tallest", async () => {
    assert.equal(await preparedHeight({ holdVideoHeight: 720 }), 720);
  });

  it("is the one kept or picked, also above the page's own limit for Auto", async () => {
    const abrRestrictions = { maxHeight: 720 };
    assert.equal(
      await preparedHeight({ holdVideoHeight: 1080, abrRestrictions }),
      1080,
    );
    assert.equal(
      await preparedHeight({ preferredVideoHeight: 1080, abrRestrictions }),
      1080,
    );
  });

  it("is the one picked by hand, whatever Auto was lowered to", async () => {
    keepAutoLimit({ codec: "av01", height: 360, rate: 1 });
    assert.equal(await preparedHeight({ preferredVideoHeight: 480 }), 480);
    assert.equal(await preparedHeight({ preferredVideoHeight: 1080 }), 1080);
  });
});

describe("the limit a lesson starts under", () => {
  it("is only the one found for the codec the lesson plays", () => {
    keepAutoLimit({ codec: "avc1", height: 720, rate: 1 });
    assert.equal(startAutoLimit(["avc1"]), 720);
    assert.equal(startAutoLimit(["av01", "avc1"], H264_ONLY), 720);
    assert.equal(startAutoLimit(["av01", "avc1"], BOTH), null);
    assert.equal(startAutoLimit(["av01", "avc1"]), null);
  });
});

describe("the height a lesson kept on the device starts at", () => {
  const AV1 = ["av01", "avc1"];
  const kept = (codec: string, height: number, pieces: number) => ({
    codec,
    height,
    pieces,
  });

  it("is the one with the most pieces, the taller of two alike", () => {
    const both = [kept("av01", 720, 40), kept("av01", 1080, 40)];
    assert.equal(keptStartHeight(both, AV1), 1080);
    assert.equal(keptStartHeight([...both, kept("av01", 480, 60)], AV1), 480);
    assert.equal(keptStartHeight([kept("av01", 720, 9)], AV1), undefined);
  });

  it("is not one this device could not keep up with", () => {
    keepAutoLimit({ codec: "av01", height: 720, rate: 1 });
    const tall = kept("av01", 1080, 60);
    assert.equal(keptStartHeight([tall, kept("av01", 720, 12)], AV1), 720);
    assert.equal(keptStartHeight([tall], AV1), undefined);
    // Nor an old copy in the codec the lesson does not play.
    assert.equal(
      keptStartHeight([tall, kept("avc1", 1080, 60)], AV1),
      undefined,
    );
    keepAutoLimit({ codec: "avc1", height: 720, rate: 1 });
    assert.equal(keptStartHeight([tall], AV1), 1080);
  });

  it("is any one of them with Auto's lowered limit switched off", () => {
    keepAutoLimit({ codec: "av01", height: 720, rate: 1 });
    const both = [kept("av01", 1080, 60), kept("av01", 720, 12)];
    assert.equal(keptStartHeight(both, AV1, undefined, false), 1080);
  });

  it("counts only the codec the lesson plays", () => {
    // AV1 failed here: the lesson plays H.264, of which nothing is kept.
    const av1 = [kept("av01", 1080, 60)];
    assert.equal(keptStartHeight(av1, ["avc1"]), undefined);
    const h264 = [kept("avc1", 1080, 60)];
    assert.equal(keptStartHeight(h264, AV1, BOTH), undefined);
    // A lesson with no AV1, or one that does not say.
    assert.equal(keptStartHeight(h264, AV1, H264_ONLY), 1080);
    assert.equal(keptStartHeight(h264, AV1), 1080);
  });
});
