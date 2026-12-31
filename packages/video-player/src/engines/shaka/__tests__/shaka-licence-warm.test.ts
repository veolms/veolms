/// <reference types="node" />
/**
 * A hovered lesson's preload asks for its licence as a warm-up (`warm=1`):
 * the key server counts the video time a learner takes keys for (4 hours an
 * hour at most) but counts a warm-up at a fraction, so a pointer crossing a
 * list of lessons is not mistaken for someone copying a course.
 *
 * Shaka is replaced by a stand-in whose networking engine keeps the request
 * filters a preload registers, so a test can run a request through them.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";

import type { VideoSource } from "../../../core/types";
import { shakaLicenceWait } from "../shaka-internal";
import {
  getEarlyShakaPreloadSession,
  releaseEarlyShakaLicence,
  setEarlyShakaPreloadSessionForTests,
  startEarlyShakaPreload,
} from "../shaka-early-preload";

const LICENSE = 2;
const SEGMENT = 1;
const LICENCE_URL = "https://api.test/v1/drm/clearkey/license";

type Filter = (type: number, request: unknown) => unknown;

class StandInPlayer {
  static isBrowserSupported() {
    return true;
  }
  filters: Filter[] = [];
  destroyed = false;
  async preload() {
    return { destroy: async () => undefined };
  }
  getNetworkingEngine() {
    return {
      registerRequestFilter: (filter: Filter) => this.filters.push(filter),
      unregisterRequestFilter: () => undefined,
      registerResponseFilter: () => undefined,
      unregisterResponseFilter: () => undefined,
    };
  }
  async destroy() {
    this.destroyed = true;
  }
}

function withNoOps<T extends object>(target: T): T {
  return new Proxy(target, {
    get: (object, key) =>
      key in object
        ? (object as Record<string | symbol, unknown>)[key]
        : key === "then" || key === "default"
          ? undefined
          : () => ({}),
  });
}

const runtime = withNoOps({
  Player: new Proxy(StandInPlayer, {
    construct: (Type) => withNoOps(new Type()),
  }),
  polyfill: { installAll: () => undefined },
  net: { NetworkingEngine: { RequestType: { LICENSE, SEGMENT } } },
});
const runtimeLoader = async () => runtime;

const lesson = (n: number): VideoSource =>
  ({
    src: `https://cdn.test/lesson-${n}/manifest.mpd`,
    id: `course-lesson-${n}`,
    type: "dash",
  }) as VideoSource;

function preloadPlayer(): StandInPlayer {
  const player = getEarlyShakaPreloadSession()?.player;
  assert.ok(player, "a preload player");
  return player as unknown as StandInPlayer;
}

/** Runs a request through the player's filters; returns the uris it ends up with. */
async function send(player: StandInPlayer, type: number, uri = LICENCE_URL) {
  const request = { uris: [uri] };
  for (const filter of player.filters) await filter(type, request);
  return request.uris;
}

beforeEach(() => {
  (globalThis as { document?: unknown }).document = {};
  setEarlyShakaPreloadSessionForTests(null);
});

afterEach(() => {
  setEarlyShakaPreloadSessionForTests(null);
  delete (globalThis as { document?: unknown }).document;
});

it("asks for a hovered lesson's licence as a warm-up, not its segments", async () => {
  await startEarlyShakaPreload(lesson(3), {
    runtimeLoader,
    speculative: true,
    warmLicence: true,
  });
  const player = preloadPlayer();
  assert.deepEqual(await send(player, SEGMENT, "https://cdn.test/s.m4s"), [
    "https://cdn.test/s.m4s",
  ]);
  assert.deepEqual(await send(player, LICENSE), [`${LICENCE_URL}?warm=1`]);
  assert.deepEqual(await send(player, LICENSE, `${LICENCE_URL}?scope=media`), [
    `${LICENCE_URL}?scope=media&warm=1`,
  ]);

  // Another lesson being opened changes nothing.
  releaseEarlyShakaLicence(lesson(4));
  assert.deepEqual(await send(player, LICENSE), [`${LICENCE_URL}?warm=1`]);

  releaseEarlyShakaLicence(lesson(3));
  // Once opened, later licence requests are real ones.
  assert.deepEqual(await send(player, LICENSE), [LICENCE_URL]);
});

it("makes the licence a real one when the page opening the lesson takes the preload over", async () => {
  await startEarlyShakaPreload(lesson(5), {
    runtimeLoader,
    speculative: true,
    warmLicence: true,
  });
  const player = preloadPlayer();
  assert.deepEqual(await send(player, LICENSE), [`${LICENCE_URL}?warm=1`]);

  await startEarlyShakaPreload(lesson(5), { runtimeLoader });
  assert.deepEqual(await send(player, LICENSE), [LICENCE_URL]);
});

it("asks with a real request when a warm-up's try after the opening is made", async () => {
  await startEarlyShakaPreload(lesson(6), {
    runtimeLoader,
    speculative: true,
    warmLicence: true,
  });
  const player = preloadPlayer();
  for (const address of [
    LICENCE_URL,
    `${LICENCE_URL}?scope=media`,
    `${LICENCE_URL}?scope=media#part`,
  ]) {
    // Shaka sends one request through the filters again for every try.
    const request = { uris: [address] };
    const attempt = async () => {
      for (const filter of player.filters) await filter(LICENSE, request);
      return request.uris[0];
    };
    const session = getEarlyShakaPreloadSession();
    session!.licenceWarm!.released = false;
    assert.match((await attempt())!, /[?&]warm=1/);
    releaseEarlyShakaLicence(lesson(6));
    assert.equal(await attempt(), address);
  }
});

it("does not mark the licence of a next lesson preloaded to play", async () => {
  await startEarlyShakaPreload(lesson(7), {
    runtimeLoader,
    speculative: true,
  });
  assert.deepEqual(await send(preloadPlayer(), LICENSE), [LICENCE_URL]);
});

it("knows of a prepared lesson's licence request until it is answered", async () => {
  await startEarlyShakaPreload(lesson(8), { runtimeLoader, speculative: true });
  const player = preloadPlayer();
  const wait = shakaLicenceWait(player as never);
  assert.equal(wait.askedAt, 0);
  await send(player, SEGMENT, "https://cdn.test/s.m4s");
  assert.equal(wait.askedAt, 0);
  await send(player, LICENSE);
  assert.ok(wait.askedAt > 0);
  const response = { uri: LICENCE_URL, headers: {}, data: new ArrayBuffer(0) };
  await getEarlyShakaPreloadSession()?.networkingFilters?.responseFilter?.(
    LICENSE,
    response,
  );
  assert.equal(wait.askedAt, 0);
});
