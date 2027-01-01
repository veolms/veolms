/// <reference types="node" />
/**
 * A lesson is opened and playing, and the lesson after it is prepared. Then
 * the page's own request to prepare the OPENED lesson arrives late. It used
 * to throw the next lesson's preparation away and fetch the opened lesson's
 * start a second time.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";

import type { VideoSource } from "../../../core/types";
import {
  forgetAdoptedShakaPreload,
  getEarlyShakaPreloadSession,
  noteShakaSourceLoading,
  setEarlyShakaPreloadSessionForTests,
  startEarlyShakaPreload,
} from "../shaka-early-preload";
import { resetVideoCodecChoiceForTests } from "../codec-choice";

/** Every address a player was given to prepare, in order. */
let prepared: string[] = [];
let destroyed = 0;

class StandInPlayer {
  static isBrowserSupported() {
    return true;
  }
  async preload(src: string) {
    prepared.push(src);
    return { destroy: async () => undefined };
  }
  async destroy() {
    destroyed += 1;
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
  net: { NetworkingEngine: { RequestType: {} } },
});
const runtimeLoader = async () => runtime;

const lesson = (n: number, folder = "r1"): VideoSource =>
  ({
    src: `https://cdn.test/lesson-${n}/${folder}/manifest.mpd`,
    id: `course-lesson-${n}`,
    type: "dash",
  }) as VideoSource;

const engine = {};
const page = globalThis as { document?: unknown };
let documentBefore: unknown;

beforeEach(() => {
  documentBefore = page.document;
  page.document = {};
  prepared = [];
  destroyed = 0;
  resetVideoCodecChoiceForTests();
  setEarlyShakaPreloadSessionForTests(null);
});
afterEach(() => {
  forgetAdoptedShakaPreload(engine);
  setEarlyShakaPreloadSessionForTests(null);
  page.document = documentBefore;
});

/** Lesson 1 is playing, and lesson 2 is prepared after it. */
async function playingWithNextPrepared() {
  noteShakaSourceLoading(lesson(1).src, engine);
  const next = await startEarlyShakaPreload(lesson(2), {
    runtimeLoader,
    speculative: true,
  });
  assert.ok(next?.player, "the next lesson was not prepared");
  assert.deepEqual(prepared, [lesson(2).src]);
  return next;
}

it("a late request for the lesson being played keeps the next lesson's preparation", async () => {
  const next = await playingWithNextPrepared();

  const late = await startEarlyShakaPreload(lesson(1), { runtimeLoader });

  assert.equal(late, null, "the playing lesson was prepared again");
  assert.deepEqual(prepared, [lesson(2).src], "its start was fetched again");
  assert.equal(destroyed, 0, "the next lesson's preparation was thrown away");
  assert.equal(getEarlyShakaPreloadSession(), next);
  assert.equal(next.consumed, false);
});

it("a lesson that was opened and left can be prepared again", async () => {
  await playingWithNextPrepared();
  forgetAdoptedShakaPreload(engine);

  const again = await startEarlyShakaPreload(lesson(1), { runtimeLoader });

  assert.ok(again?.player);
  assert.deepEqual(prepared, [lesson(2).src, lesson(1).src]);
});

it("the same lesson from another place (another quality, published again) is not the one being played", async () => {
  await playingWithNextPrepared();

  const other = await startEarlyShakaPreload(lesson(1, "r2"), {
    runtimeLoader,
  });

  assert.ok(other?.player);
  assert.deepEqual(prepared, [lesson(2).src, lesson(1, "r2").src]);
});

it("another lesson still takes the place of the prepared one", async () => {
  await playingWithNextPrepared();

  const other = await startEarlyShakaPreload(lesson(3), { runtimeLoader });

  assert.ok(other?.player);
  assert.deepEqual(prepared, [lesson(2).src, lesson(3).src]);
  assert.equal(destroyed, 1);
});
