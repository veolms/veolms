/// <reference types="node" />
/**
 * A hovered lesson's preload fetches the start of its video but holds its
 * licence until the lesson is opened: the key server counts every video a
 * learner gets a licence for (30 an hour), and on 9 Dec 2026 two learners
 * were stopped having played none of the 30 videos their hovers counted.
 *
 * Shaka is replaced by a stand-in whose networking engine keeps the request
 * filters a preload registers, so a test can run a request through them.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";

import type { VideoSource } from "../../../core/types";
import {
  abandonEarlyShakaPreloadSession,
  getEarlyShakaPreloadSession,
  releaseEarlyShakaLicence,
  setEarlyShakaPreloadSessionForTests,
  startEarlyShakaPreload,
} from "../shaka-early-preload";

const LICENSE = 2;
const SEGMENT = 1;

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

/** Runs a request through the player's filters; "sent" once they pass. */
function send(player: StandInPlayer, type: number) {
  const state = { outcome: "waiting" as "waiting" | "sent" | "failed" };
  void (async () => {
    for (const filter of player.filters) await filter(type, { uris: [] });
  })().then(
    () => (state.outcome = "sent"),
    () => (state.outcome = "failed"),
  );
  return state;
}

const settle = () => new Promise((done) => setTimeout(done, 5));

beforeEach(() => {
  (globalThis as { document?: unknown }).document = {};
  setEarlyShakaPreloadSessionForTests(null);
});

afterEach(() => {
  setEarlyShakaPreloadSessionForTests(null);
  delete (globalThis as { document?: unknown }).document;
});

it("holds a hovered lesson's licence, not its segments, until it is opened", async () => {
  await startEarlyShakaPreload(lesson(3), {
    runtimeLoader,
    speculative: true,
    holdLicence: true,
  });
  const player = preloadPlayer();
  const segment = send(player, SEGMENT);
  const licence = send(player, LICENSE);
  await settle();
  assert.equal(segment.outcome, "sent");
  assert.equal(licence.outcome, "waiting");

  // Another lesson being opened lets nothing through.
  releaseEarlyShakaLicence(lesson(4));
  await settle();
  assert.equal(licence.outcome, "waiting");

  releaseEarlyShakaLicence(lesson(3));
  await settle();
  assert.equal(licence.outcome, "sent");
  // Once opened, later licence requests are not held.
  const later = send(player, LICENSE);
  await settle();
  assert.equal(later.outcome, "sent");
});

it("lets the licence go when the page opening the lesson takes the preload over", async () => {
  await startEarlyShakaPreload(lesson(5), {
    runtimeLoader,
    speculative: true,
    holdLicence: true,
  });
  const licence = send(preloadPlayer(), LICENSE);
  await settle();
  assert.equal(licence.outcome, "waiting");

  await startEarlyShakaPreload(lesson(5), { runtimeLoader });
  await settle();
  assert.equal(licence.outcome, "sent");
});

it("never sends a held licence when the preload is dropped, and its player still goes", async () => {
  await startEarlyShakaPreload(lesson(6), {
    runtimeLoader,
    speculative: true,
    holdLicence: true,
  });
  const player = preloadPlayer();
  const licence = send(player, LICENSE);
  await abandonEarlyShakaPreloadSession({ destroyPlayer: true });
  await settle();
  assert.equal(licence.outcome, "failed");
  assert.equal(player.destroyed, true);
});

it("does not hold the licence of a next lesson preloaded to play", async () => {
  await startEarlyShakaPreload(lesson(7), {
    runtimeLoader,
    speculative: true,
  });
  const licence = send(preloadPlayer(), LICENSE);
  await settle();
  assert.equal(licence.outcome, "sent");
});
