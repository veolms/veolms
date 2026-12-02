/// <reference types="node" />
/**
 * A lesson can carry H.264 and AV1 at the same heights, and Opus and AAC
 * sound. The device decides once which video codec it plays (AV1 only
 * where it decodes well), every lesson then keeps one codec, and a lesson
 * whose AV1 fails plays H.264 from then on.
 */
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import type { VideoSource } from "../../../core/types";
import {
  decideVideoCodec,
  isHandheldDevice,
  noteAv1Failure,
  preferredVideoCodecs,
  resetVideoCodecChoiceForTests,
  setVideoCodecOverride,
} from "../codec-choice";
import {
  createShakaConfiguration,
  type ShakaRuntimeLike,
} from "../shaka-internal";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, String(value)),
    removeItem: (key: string) => store.delete(key),
  },
});

/** The device as if it had already been checked. */
function deviceDecided(choice: "av1" | "h264") {
  store.set(
    "veolms.videoCodec",
    JSON.stringify({ choice, reason: "test", at: Date.now() }),
  );
  resetVideoCodecChoiceForTests();
}

beforeEach(() => {
  store.clear();
  resetVideoCodecChoiceForTests();
});

const computer = { handheld: false, cores: 8, memoryGB: 8 };
const phone = { handheld: true, cores: 8, memoryGB: 8 };

describe("which video codec the device plays", () => {
  it("AV1 where the browser decodes it in hardware, phone or computer", () => {
    const hardware = { supported: true, smooth: true, powerEfficient: true };
    assert.equal(decideVideoCodec(hardware, phone).choice, "av1");
    assert.equal(decideVideoCodec(hardware, computer).choice, "av1");
  });

  it("AV1 in software only on a computer that plays it smoothly", () => {
    const software = { supported: true, smooth: true, powerEfficient: false };
    assert.equal(decideVideoCodec(software, computer).choice, "av1");
    assert.equal(decideVideoCodec(software, phone).choice, "h264");
    assert.equal(
      decideVideoCodec(software, { handheld: false, cores: 2, memoryGB: 8 })
        .choice,
      "h264",
    );
    assert.equal(
      decideVideoCodec({ ...software, smooth: false }, computer).choice,
      "h264",
    );
  });

  it("H.264 where AV1 is not supported or the browser cannot be asked", () => {
    assert.equal(
      decideVideoCodec(
        { supported: false, smooth: false, powerEfficient: false },
        computer,
      ).choice,
      "h264",
    );
    assert.equal(decideVideoCodec(null, computer).choice, "h264");
  });

  it("an iPad asking for the desktop site counts as handheld", () => {
    const mac =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
    assert.equal(isHandheldDevice({ userAgent: mac, maxTouchPoints: 5 }), true);
    assert.equal(
      isHandheldDevice({ userAgent: mac, maxTouchPoints: 0 }),
      false,
    );
    assert.equal(
      isHandheldDevice({ userAgent: "Mozilla/5.0 (Linux; Android 14)" }),
      true,
    );
  });

  it("H.264 until the device has been checked once", () => {
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
  });

  it("AV1 first, H.264 for lessons that have no AV1, once decided", () => {
    deviceDecided("av1");
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["av01", "avc1"]);
  });
});

describe("AV1 that fails to decode", () => {
  it("one lesson goes to H.264; a second decode error turns AV1 off", () => {
    deviceDecided("av1");
    assert.equal(noteAv1Failure("lesson-1", { countForDevice: true }), true);
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
    assert.deepEqual(preferredVideoCodecs("lesson-2"), ["av01", "avc1"]);

    assert.equal(noteAv1Failure("lesson-2", { countForDevice: true }), true);
    assert.deepEqual(preferredVideoCodecs("lesson-3"), ["avc1"]);
  });

  it("pictures that only stopped move those lessons, not the device", () => {
    deviceDecided("av1");
    noteAv1Failure("lesson-1");
    noteAv1Failure("lesson-2");
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
    assert.deepEqual(preferredVideoCodecs("lesson-2"), ["avc1"]);
    assert.deepEqual(preferredVideoCodecs("lesson-3"), ["av01", "avc1"]);
  });

  it("does not ask for a reload when AV1 was not the choice", () => {
    deviceDecided("h264");
    assert.equal(noteAv1Failure("lesson-1"), false);
  });

  it("the test override wins over the device and its failures", () => {
    deviceDecided("h264");
    setVideoCodecOverride("av1");
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["av01", "avc1"]);
    setVideoCodecOverride("auto");
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
  });
});

describe("the Shaka configuration", () => {
  const runtime = {} as unknown as ShakaRuntimeLike;
  const lesson = {
    id: "lesson-1",
    src: "https://cdn.example.test/x/manifest-oa-av1-ll.mpd?v=2",
  } as VideoSource;
  const codecs = (configuration: Record<string, unknown>, key: string) =>
    (configuration[key] as { codec: string }[]).map((entry) => entry.codec);

  it("prefers the device's video codec and Opus, then AAC", () => {
    deviceDecided("av1");
    const configuration = createShakaConfiguration(lesson, runtime);
    assert.deepEqual(codecs(configuration, "preferredVideo"), ["av01", "avc1"]);
    assert.deepEqual(codecs(configuration, "preferredAudio"), ["opus", "mp4a"]);
  });

  it("plays H.264 for a lesson whose AV1 failed", () => {
    deviceDecided("av1");
    noteAv1Failure("lesson-1");
    const configuration = createShakaConfiguration(lesson, runtime);
    assert.deepEqual(codecs(configuration, "preferredVideo"), ["avc1"]);
  });

  it("a source can name its own codecs", () => {
    const configuration = createShakaConfiguration(
      {
        ...lesson,
        streaming: { videoCodecs: ["avc1"], audioCodecs: ["mp4a"] },
      },
      runtime,
    );
    assert.deepEqual(codecs(configuration, "preferredVideo"), ["avc1"]);
    assert.deepEqual(codecs(configuration, "preferredAudio"), ["mp4a"]);
  });
});
