/// <reference types="node" />
/**
 * The first lesson on a device: the browser has not yet said whether it
 * decodes AV1. The player waits for that answer (a quarter of a second at
 * most) and then loads once, in the codec the device keeps.
 */
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";

import { resetVideoCodecChoiceForTests } from "../codec-choice";
import { ShakaVideoEngine } from "../ShakaVideoEngine";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Any call the test does not care about does nothing. */
function lenient<T extends object>(target: T): T {
  return new Proxy(target, {
    get: (object, key) =>
      key in object
        ? Reflect.get(object, key)
        : key === "then" || key === "default"
          ? undefined
          : () => undefined,
  });
}

/** The codecs preferred at each load. */
const loads: string[][] = [];

class StandInPlayer {
  static isBrowserSupported = () => true;
  private preferred: { codec: string }[] = [];
  configure(configuration: { preferredVideo?: { codec: string }[] }) {
    this.preferred = configuration.preferredVideo ?? this.preferred;
    return true;
  }
  async load() {
    loads.push(this.preferred.map(({ codec }) => codec));
  }
  async attach() {}
  async destroy() {}
  getVariantTracks = () => [];
  getAudioTracks = () => [];
  getTextTracks = () => [];
}

function standInMedia(): HTMLMediaElement {
  const none = { length: 0 };
  return Object.assign(new EventTarget(), {
    src: "",
    currentSrc: "",
    paused: true,
    ended: false,
    currentTime: 0,
    duration: Number.NaN,
    volume: 1,
    muted: false,
    playbackRate: 1,
    readyState: 0,
    networkState: 0,
    seeking: false,
    error: null,
    textTracks: Object.assign(new EventTarget(), none),
    buffered: none,
    seekable: none,
    played: none,
    style: {},
    dataset: {},
    parentElement: null,
    pause: () => undefined,
    load: () => undefined,
    hasAttribute: () => false,
    getAttribute: () => null,
    setAttribute: () => undefined,
    removeAttribute: () => undefined,
    closest: () => null,
    canPlayType: () => "",
  }) as unknown as HTMLMediaElement;
}

let engine: ShakaVideoEngine;
afterEach(() => engine.destroy());

/** A page opens; its browser answers about AV1 after `ms`. */
async function openPlayer(ms: number): Promise<void> {
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), {
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      location: { href: "https://lessons.test/" },
    }),
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      mediaCapabilities: {
        decodingInfo: async () => {
          await sleep(ms);
          return { supported: true, smooth: true, powerEfficient: true };
        },
      },
    },
  });
  resetVideoCodecChoiceForTests();
  loads.length = 0;
  const runtime = lenient({
    Player: new Proxy(StandInPlayer, {
      construct: (Type) => lenient(new Type()),
    }),
    polyfill: { installAll: () => undefined },
  });
  engine = new ShakaVideoEngine({ runtimeLoader: async () => runtime });
  await engine.attach(standInMedia());
}

const lesson = (n: number) => ({
  id: `lesson-${n}`,
  src: `https://cdn.test/${n}/manifest.mpd`,
});

it("the first load waits for the answer about AV1", async () => {
  await openPlayer(40);
  await engine.load(lesson(1));
  assert.deepEqual(loads, [["av01", "avc1"]]);
});

it("another lesson opened during the wait is the only one loaded", async () => {
  await openPlayer(40);
  const first = engine.load(lesson(1));
  await sleep(5);
  await Promise.all([first, engine.load(lesson(2))]);
  assert.equal(loads.length, 1);
  assert.equal(engine.getSnapshot().source?.id, "lesson-2");
});
