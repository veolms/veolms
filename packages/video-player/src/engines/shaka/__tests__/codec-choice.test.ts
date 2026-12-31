/// <reference types="node" />
/**
 * A lesson can carry H.264 and AV1 at the same heights, and Opus and AAC
 * sound. The device decides once which video codec it plays (AV1 only
 * where it decodes well), every lesson then keeps one codec, and a lesson
 * whose AV1 fails plays H.264 from then on.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import type { VideoSource } from "../../../core/types";
import {
  buildPlaybackCapabilityConfig,
  checkVideoCodecSupport,
  decideVideoCodec,
  deviceVideoCodec,
  evaluateCodecSpeedCapability,
  isHandheldDevice,
  migrateVideoCodecStorage,
  noteAv1Failure,
  preferredVideoCodecs,
  queryPlaybackCodecCapability,
  readOverrideFromAddress,
  resetVideoCodecChoiceForTests,
  setVideoCodecOverride,
  videoCodecSettled,
  type MediaCapabilityInfoLike,
} from "../codec-choice";
import {
  createShakaConfiguration,
  type ShakaRuntimeLike,
} from "../shaka-internal";

const store = new Map<string, string>();
const tabStore = new Map<string, string>();
for (const [name, kept] of [
  ["localStorage", store],
  ["sessionStorage", tabStore],
] as const) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, String(value)),
      removeItem: (key: string) => kept.delete(key),
    },
  });
}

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
  tabStore.clear();
  resetVideoCodecChoiceForTests();
});

const computer = { handheld: false };
const phone = { handheld: true };

describe("which video codec the device plays", () => {
  it("AV1 where the browser decodes it in hardware, phone or computer", () => {
    const hardware = { supported: true, smooth: true, powerEfficient: true };
    assert.equal(decideVideoCodec(hardware, phone).choice, "av1");
    assert.equal(decideVideoCodec(hardware, computer).choice, "av1");
  });

  it("H.264 where only software decodes AV1, even smoothly on a computer", () => {
    const software = { supported: true, smooth: true, powerEfficient: false };
    assert.equal(decideVideoCodec(software, computer).choice, "h264");
    assert.equal(decideVideoCodec(software, phone).choice, "h264");
    assert.equal(
      decideVideoCodec({ ...software, smooth: false }, computer).choice,
      "h264",
    );
  });

  it("checks MediaCapabilities with actual FPS and playbackRate headroom", async () => {
    const calls: MediaDecodingConfiguration[] = [];
    const built = buildPlaybackCapabilityConfig({
      codec: "av01.0.08M.08",
      width: 1920,
      height: 1080,
      bitrate: 1_200_000,
      frameRate: 50,
      playbackRate: 2,
    });
    assert.equal(built.effectiveFrameRate, 100);
    assert.equal(built.video.framerate, 100);
    assert.equal(built.video.bitrate, 2_400_000);

    const res = await queryPlaybackCodecCapability(
      {
        codec: "av01.0.08M.08",
        width: 1280,
        height: 720,
        bitrate: 800_000,
        frameRate: 50,
        playbackRate: 1.5,
      },
      {
        decodingInfo: async (cfg) => {
          calls.push(cfg);
          return { supported: true, smooth: false, powerEfficient: false };
        },
      },
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.video?.framerate, 75);
    assert.equal(res?.effectiveFrameRate, 75);
    assert.equal(res?.smooth, false);

    assert.deepEqual(
      evaluateCodecSpeedCapability(
        { supported: true, smooth: false, powerEfficient: false },
        { supported: true, smooth: true, powerEfficient: true },
        { handheld: false },
      ),
      { shouldPreferH264: true, reason: "h264-smoother-at-rate" },
    );
    assert.deepEqual(
      evaluateCodecSpeedCapability(
        { supported: true, smooth: true, powerEfficient: false },
        { supported: true, smooth: true, powerEfficient: true },
        { handheld: false },
      ),
      { shouldPreferH264: false, reason: "av1-capable" },
    );
  });

  it("ignores navigator.hardwareConcurrency and deviceMemory in checkVideoCodecSupport", async () => {
    const originalNav = globalThis.navigator;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
        maxTouchPoints: 0,
        hardwareConcurrency: 2,
        deviceMemory: 2,
        mediaCapabilities: {
          decodingInfo: async () => ({
            supported: true,
            smooth: true,
            powerEfficient: true,
          }),
        },
      },
    });
    try {
      const decision = await checkVideoCodecSupport();
      assert.equal(decision.choice, "av1");
      assert.equal(decision.highRateSmooth, true);
    } finally {
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: originalNav,
      });
    }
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

describe("a decision stored by an earlier version", () => {
  it("AV1 in software on a computer is not followed", () => {
    store.set(
      "veolms.videoCodec",
      JSON.stringify({
        choice: "av1",
        reason: "software-computer",
        at: Date.now(),
      }),
    );
    assert.equal(deviceVideoCodec().choice, "h264");
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
  });

  it("AV1 in hardware is", () => {
    store.set(
      "veolms.videoCodec",
      JSON.stringify({ choice: "av1", reason: "hardware", at: Date.now() }),
    );
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["av01", "avc1"]);
  });
});

describe("?videoCodec= in the page address", () => {
  /** A page opened at this address, in the same tab or a new one. */
  function open(search: string, options: { newTab?: boolean } = {}) {
    if (options.newTab) tabStore.clear();
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: { href: `https://lessons.test/watch${search}` },
    });
    readOverrideFromAddress();
  }
  afterEach(() => {
    delete (globalThis as { location?: unknown }).location;
  });

  it("applies in this tab, and is gone in a new one", () => {
    deviceDecided("h264");
    open("?videoCodec=av1");
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["av01", "avc1"]);
    open("");
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["av01", "avc1"]);
    open("", { newTab: true });
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
  });

  it("auto clears it", () => {
    deviceDecided("h264");
    open("?videoCodec=av1");
    open("?videoCodec=auto");
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
  });

  it("an override set from code stays for new tabs", () => {
    deviceDecided("h264");
    setVideoCodecOverride("av1");
    open("", { newTab: true });
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["av01", "avc1"]);
  });

  it("one that an earlier version stored for good is cleared once", () => {
    store.set("veolms.videoCodecOverride", JSON.stringify("av1"));
    deviceDecided("h264");
    migrateVideoCodecStorage();
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
  });
});

describe("the one-time clean-up of what earlier versions stored", () => {
  const stored = (key: string) => store.get(`veolms.${key}`) ?? null;

  it("forgets lessons marked after a pause, and AV1 chosen in software", () => {
    const now = Date.now();
    const software = { choice: "av1", reason: "software-computer", at: now };
    store.set("veolms.av1FailedLessons", JSON.stringify({ "lesson-1": now }));
    store.set("veolms.videoCodec", JSON.stringify(software));
    migrateVideoCodecStorage();
    assert.equal(stored("av1FailedLessons"), "{}");
    assert.equal(stored("videoCodec"), null);
  });

  it("keeps decode errors, AV1 turned off, and other decisions", () => {
    const now = Date.now();
    const kept = {
      "veolms.av1DecodeFailedLessons": JSON.stringify({ "lesson-1": now }),
      "veolms.av1Off": JSON.stringify({ at: now }),
      "veolms.videoCodec": JSON.stringify({
        choice: "av1",
        reason: "hardware",
        at: now,
      }),
    };
    for (const [key, value] of Object.entries(kept)) store.set(key, value);
    migrateVideoCodecStorage();
    for (const [key, value] of Object.entries(kept)) {
      assert.equal(store.get(key), value);
    }
  });

  it("keeps a lesson with a decode error on H.264, and only that one", () => {
    deviceDecided("av1");
    noteAv1Failure("decode-error", { countForDevice: true });
    noteAv1Failure("paused");
    assert.equal(stored("av1Off"), null);
    migrateVideoCodecStorage();
    assert.deepEqual(preferredVideoCodecs("decode-error"), ["avc1"]);
    assert.deepEqual(preferredVideoCodecs("paused"), ["av01", "avc1"]);
  });

  it("runs once: a lesson that fails later stays marked", () => {
    migrateVideoCodecStorage();
    deviceDecided("av1");
    noteAv1Failure("lesson-1");
    migrateVideoCodecStorage();
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
  });
});

const AV1_IN_HARDWARE = {
  supported: true,
  smooth: true,
  powerEfficient: true,
};
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

/** The browser the page runs in, and what it answers about AV1. */
function browser(
  nav: Record<string, unknown>,
  answer: (asked?: {
    video?: { framerate?: number };
  }) => Promise<MediaCapabilityInfoLike> = async () => AV1_IN_HARDWARE,
) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      maxTouchPoints: 0,
      ...nav,
      mediaCapabilities: { decodingInfo: answer },
    },
  });
}

afterEach(() => {
  if (realNavigator) {
    Object.defineProperty(globalThis, "navigator", realNavigator);
  }
});

const MAC_SAFARI = {
  vendor: "Apple Computer, Inc.",
  platform: "MacIntel",
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15",
};
const IPHONE_SAFARI = {
  vendor: "Apple Computer, Inc.",
  platform: "iPhone",
  maxTouchPoints: 5,
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1",
};

describe("browsers where Shaka decrypts lessons in page script", () => {
  const inScript = {
    "iPhone Safari": IPHONE_SAFARI,
    "iPhone Chrome": {
      ...IPHONE_SAFARI,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1",
    },
    "an iPad asking for the desktop site": { ...MAC_SAFARI, maxTouchPoints: 5 },
    "Mac Safari": MAC_SAFARI,
  };
  for (const [name, nav] of Object.entries(inScript)) {
    it(`${name} plays H.264 though it decodes AV1 in hardware`, async () => {
      browser(nav);
      await checkVideoCodecSupport();
      assert.equal(deviceVideoCodec().choice, "h264");
      assert.equal(deviceVideoCodec().reason, "script-decryption");
      assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
    });

    it(`${name} plays H.264 with AV1 stored from an earlier visit`, () => {
      browser(nav);
      deviceDecided("av1");
      assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
    });
  }

  it("the test override still gives AV1 there", () => {
    browser(IPHONE_SAFARI);
    setVideoCodecOverride("av1");
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["av01", "avc1"]);
  });

  const inBrowser = {
    "Mac Chrome": {
      vendor: "Google Inc.",
      platform: "MacIntel",
      userAgentData: { mobile: false, platform: "macOS" },
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
    },
    "Mac Firefox": {
      vendor: "",
      platform: "MacIntel",
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0",
    },
    "Android Chrome": {
      vendor: "Google Inc.",
      platform: "Linux armv81",
      maxTouchPoints: 5,
      userAgentData: { mobile: true, platform: "Android" },
      userAgent:
        "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
    },
  };
  for (const [name, nav] of Object.entries(inBrowser)) {
    it(`${name} keeps AV1 in hardware`, async () => {
      browser(nav);
      await checkVideoCodecSupport();
      assert.deepEqual(preferredVideoCodecs("lesson-1"), ["av01", "avc1"]);
    });
  }
});

describe("waiting for the first codec answer", () => {
  const never = () => new Promise<MediaCapabilityInfoLike>(() => undefined);
  const WINDOWS_CHROME = {
    vendor: "Google Inc.",
    platform: "Win32",
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  };
  async function waited(): Promise<number> {
    const start = performance.now();
    await videoCodecSettled();
    return performance.now() - start;
  }
  const DAY_MS = 24 * 3600 * 1000;

  it("does not wait when the codec is already known", async () => {
    browser(WINDOWS_CHROME, never);
    deviceDecided("av1");
    assert.ok((await waited()) < 100, "a fresh decision");

    store.clear();
    resetVideoCodecChoiceForTests();
    setVideoCodecOverride("h264");
    assert.ok((await waited()) < 100, "the override");

    store.clear();
    store.set("veolms.av1Off", JSON.stringify({ at: Date.now() }));
    assert.ok((await waited()) < 100, "AV1 turned off");

    store.clear();
    browser(IPHONE_SAFARI, never);
    assert.ok((await waited()) < 100, "decryption in page script");
  });

  it("waits for a late answer", async () => {
    browser(WINDOWS_CHROME, async () => {
      await new Promise((done) => setTimeout(done, 60));
      return AV1_IN_HARDWARE;
    });
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
    await videoCodecSettled();
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["av01", "avc1"]);
  });

  it("keeps a stored answer that is too old for this page, the new one for the next", async () => {
    let answer = (_: MediaCapabilityInfoLike) => {};
    const asked = new Promise<MediaCapabilityInfoLike>((done) => {
      answer = done;
    });
    browser(WINDOWS_CHROME, () => asked);
    store.set(
      "veolms.videoCodec",
      JSON.stringify({
        choice: "av1",
        reason: "hardware",
        at: Date.now() - 8 * DAY_MS,
      }),
    );
    assert.ok((await waited()) < 100, "the old answer");
    answer({ ...AV1_IN_HARDWARE, powerEfficient: false });
    await checkVideoCodecSupport();
    // A lesson loaded in AV1 can still move to H.264 when AV1 fails.
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["av01", "avc1"]);
    assert.equal(noteAv1Failure("lesson-1"), true);

    resetVideoCodecChoiceForTests();
    assert.deepEqual(preferredVideoCodecs("lesson-2"), ["avc1"]);
  });

  it("does not wait for the answer about fast playback", async () => {
    browser(WINDOWS_CHROME, (asked) =>
      asked?.video?.framerate === 60
        ? never()
        : Promise.resolve(AV1_IN_HARDWARE),
    );
    assert.ok((await waited()) < 100);
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["av01", "avc1"]);
  });

  it("waits once in a page, however many lessons ask", async () => {
    browser(WINDOWS_CHROME, never);
    const early = videoCodecSettled();
    await new Promise((done) => setTimeout(done, 150));
    const ms = await waited();
    assert.ok(ms < 200, `the player waited ${ms} ms after its preload`);
    await early;
    assert.ok((await waited()) < 100, "the next lesson");
  });

  it("goes on without an answer after a quarter of a second", async () => {
    browser(WINDOWS_CHROME, never);
    const ms = await waited();
    assert.ok(ms > 200 && ms < 1_000, `waited ${ms} ms`);
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
  });

  it("stays with H.264 for the page when the answer comes after that, and takes it for the next", async () => {
    let answer = (_: MediaCapabilityInfoLike) => {};
    const asked = new Promise<MediaCapabilityInfoLike>((done) => {
      answer = done;
    });
    browser(WINDOWS_CHROME, () => asked);
    await videoCodecSettled();
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);
    answer(AV1_IN_HARDWARE);
    await checkVideoCodecSupport();
    // Else a lesson prepared in H.264 is thrown away and fetched again.
    assert.deepEqual(preferredVideoCodecs("lesson-1"), ["avc1"]);

    resetVideoCodecChoiceForTests();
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
