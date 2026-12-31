/// <reference types="node" />
/**
 * The page keeps one preloaded video (the "slot"), labelled with the lesson
 * it is for. These tests make two preloads overlap, as on production on
 * 17 Nov 2026: a learner's lesson 19 played lesson 21's video, because
 * while lesson 19's preload was clearing the old one out of the slot,
 * lesson 21's took the slot, and lesson 19's then wrote its own label on
 * it. The page saw "lesson 19", took it, and played lesson 21.
 *
 * Shaka is replaced by a stand-in whose players remember what they were
 * asked to preload, and whose teardown takes as long as a test says.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";

import type { VideoSource } from "../../../core/types";
import {
  earlyShakaPreloadMatches,
  forgetAdoptedShakaPreload,
  getEarlyShakaPreloadSession,
  noteShakaSourceLoading,
  releaseEarlyShakaLicence,
  setEarlyShakaPreloadSessionForTests,
  startEarlyShakaPreload,
  type EarlyShakaPreloadSession,
} from "../shaka-early-preload";
import { resetVideoCodecChoiceForTests } from "../codec-choice";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** How long the next player teardown takes (the window the bug needs). */
let teardownMs = 0;

class StandInPlayer {
  static isBrowserSupported() {
    return true;
  }
  /** The video this player was given to preload. */
  loading: string | null = null;
  /** The video codecs it was set to prefer when that began. */
  loadingCodecs: string[] = [];
  private preferredVideo: { codec: string }[] = [];
  configure(configuration: { preferredVideo?: { codec: string }[] }) {
    this.preferredVideo = configuration.preferredVideo ?? this.preferredVideo;
    return true;
  }
  async preload(src: string) {
    this.loading = src;
    this.loadingCodecs = this.preferredVideo.map(({ codec }) => codec);
    return { destroy: async () => undefined };
  }
  async destroy() {
    await sleep(teardownMs);
  }
}

/** Any Shaka call the preload makes that the test does not care about. */
function withNoOps<T extends object>(target: T): T {
  return new Proxy(target, {
    get: (object, key) =>
      key in object
        ? (object as Record<string | symbol, unknown>)[key]
        : // Not a promise (\`await\` must not wait on it) nor a module with
          // a \`default\` export (the runtime is read from it).
          key === "then" || key === "default"
          ? undefined
          : () => ({}),
  });
}

const runtime = withNoOps({
  Player: new Proxy(StandInPlayer, {
    construct: (Type) => withNoOps(new Type()),
  }),
  polyfill: { installAll: () => undefined },
  net: { NetworkingEngine: { RequestType: {} } },
});
/** Shaka "loads" after `ms`: how long a preload waits before its player. */
const shakaLoadsAfter = (ms: number) => async () => {
  await sleep(ms);
  return runtime;
};

const lesson = (n: number): VideoSource =>
  ({
    src: `https://cdn.test/lesson-${n}/manifest.mpd`,
    id: `course-lesson-${n}`,
    type: "dash",
  }) as VideoSource;

function holding(session: EarlyShakaPreloadSession | null) {
  const player = session?.player as unknown as StandInPlayer | undefined;
  return player?.loading ?? null;
}

/** Every moment the slot held one lesson's video under another's label. */
function watchSlot(): { mismatches: string[]; stop: () => void } {
  const mismatches: string[] = [];
  const timer = setInterval(() => {
    const session = getEarlyShakaPreloadSession();
    const video = holding(session);
    if (
      session &&
      !session.consumed &&
      video &&
      video !== session.manifestUrl
    ) {
      mismatches.push(`labelled ${session.manifestUrl}, holding ${video}`);
    }
  }, 1);
  return { mismatches, stop: () => clearInterval(timer) };
}

beforeEach(() => {
  (globalThis as { document?: unknown }).document = {};
  teardownMs = 0;
  setEarlyShakaPreloadSessionForTests(null);
});

afterEach(() => {
  setEarlyShakaPreloadSessionForTests(null);
  delete (globalThis as { document?: unknown }).document;
});

it("two overlapping preloads never leave one lesson's video under another lesson's label", async () => {
  // Lesson 21 is preloaded (a lesson the learner is likely to open).
  await startEarlyShakaPreload(lesson(21), {
    runtimeLoader: shakaLoadsAfter(0),
    speculative: true,
  });
  assert.equal(holding(getEarlyShakaPreloadSession()), lesson(21).src);

  const slot = watchSlot();
  // Lesson 19 is opened: lesson 21's preload is cleared out first, and
  // that takes a moment...
  teardownMs = 40;
  const opening19 = startEarlyShakaPreload(lesson(19), {
    runtimeLoader: shakaLoadsAfter(30),
  });
  await sleep(5);
  // ...in which lesson 21 is asked for again and takes the slot.
  teardownMs = 0;
  const preloading21 = startEarlyShakaPreload(lesson(21), {
    runtimeLoader: shakaLoadsAfter(0),
    speculative: true,
  });
  const [for19, for21] = await Promise.all([opening19, preloading21]);
  await sleep(60);
  slot.stop();

  assert.deepEqual(slot.mismatches, []);
  for (const session of [for19, for21]) {
    if (session?.player) assert.equal(holding(session), session.manifestUrl);
  }
});

it("the first preload on a device waits for the browser's answer about AV1", async () => {
  const navigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      mediaCapabilities: {
        decodingInfo: async () => {
          await sleep(40);
          return { supported: true, smooth: true, powerEfficient: true };
        },
      },
    },
  });
  resetVideoCodecChoiceForTests();
  try {
    const session = await startEarlyShakaPreload(lesson(1), {
      runtimeLoader: shakaLoadsAfter(0),
    });
    const player = session?.player as unknown as StandInPlayer;
    assert.equal(player.loading, lesson(1).src);
    assert.deepEqual(player.loadingCodecs, ["av01", "avc1"]);
  } finally {
    if (navigator) Object.defineProperty(globalThis, "navigator", navigator);
    resetVideoCodecChoiceForTests();
  }
});

it("a player never takes a preload whose video is not the lesson's, whatever its label", () => {
  const session = {
    manifestUrl: lesson(19).src,
    mediaKey: lesson(19).id,
    player: null,
    preloadPromise: null,
    consumed: false,
    ready: Promise.resolve(),
    preloadedFor: { src: lesson(21).src, id: lesson(21).id },
  } satisfies EarlyShakaPreloadSession;

  assert.equal(earlyShakaPreloadMatches(session, lesson(19)), false);
  assert.equal(earlyShakaPreloadMatches(session, lesson(21)), false);
  assert.equal(
    earlyShakaPreloadMatches(
      { ...session, preloadedFor: { src: lesson(19).src, id: lesson(19).id } },
      lesson(19),
    ),
    true,
  );
});

it("stops being a guess once its lesson is being opened", () => {
  const session: EarlyShakaPreloadSession = {
    manifestUrl: lesson(19).src,
    mediaKey: lesson(19).id,
    player: null,
    preloadPromise: null,
    consumed: false,
    speculative: true,
    ready: Promise.resolve(),
  };
  setEarlyShakaPreloadSessionForTests(session);

  releaseEarlyShakaLicence(lesson(21));
  assert.equal(session.speculative, true);
  releaseEarlyShakaLicence(lesson(19));
  assert.equal(session.speculative, false);
});

it("a video that is playing is not preloaded again for a new token in its address", async () => {
  const at = (token: string): VideoSource => ({
    ...lesson(1),
    src: `https://delivery.test/t/${token}/r1/master.m3u8`,
  });
  const player = {};
  noteShakaSourceLoading(at("pk_1.1797860344.folderA.abc123").src, player);
  const preload = (token: string) =>
    startEarlyShakaPreload(at(token), { runtimeLoader: shakaLoadsAfter(0) });

  assert.equal(await preload("pk_1.1797867544.folderA.def456"), null);
  assert.notEqual(await preload("pk_1.1797867544.folderB.def456"), null);
  forgetAdoptedShakaPreload(player);
});
