/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import { importAgainOnFailure } from "../shaka-internal";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import { createFakeShaka, FakeMedia } from "./fakePlayback";

const lesson = { source: { id: "lesson-1", src: "https://x.test/1.mpd" } };
const lost = () => new Error("Failed to fetch dynamically imported module");

/** An import that fails the first `failures` times it is asked. */
function flakyImport(failures: number) {
  const askedAt: number[] = [];
  const load = async () => {
    askedAt.push(Date.now());
    if (askedAt.length <= failures) throw lost();
    return "library";
  };
  return { askedAt, load };
}

/** A player in the page whose library fails the first time it is asked for. */
function failingFirst() {
  const shaka = createFakeShaka();
  const calls = { count: 0 };
  const engine = new ShakaVideoEngine({
    runtimeLoader: async () => {
      calls.count += 1;
      if (calls.count === 1) throw lost();
      return shaka.runtimeLoader()();
    },
  });
  const media = Object.assign(new FakeMedia(), { isConnected: true });
  return { shaka, calls, engine, media: media.asVideo() };
}

describe("the player library", () => {
  it("is asked for again when it failed once", async () => {
    const { askedAt, load } = flakyImport(1);
    assert.equal(await importAgainOnFailure(load, 30), "library");
    assert.equal(askedAt.length, 2);
    assert.ok(askedAt[1]! - askedAt[0]! >= 25, "asked again at once");
  });

  it("is given up after two more tries, and asked for anew the next time", async () => {
    const { askedAt, load } = flakyImport(3);
    await assert.rejects(importAgainOnFailure(load, 5), /Failed to fetch/u);
    assert.equal(askedAt.length, 3);
    assert.equal(await importAgainOnFailure(load, 5), "library");
  });

  it("is not asked for again while the browser is offline", async () => {
    const before = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { onLine: false },
    });
    try {
      const { askedAt, load } = flakyImport(1);
      await assert.rejects(importAgainOnFailure(load, 5));
      assert.equal(askedAt.length, 1);
    } finally {
      if (before) Object.defineProperty(globalThis, "navigator", before);
    }
  });
});

describe("an attach that failed", () => {
  it("lets go of the element, so attaching it again is done in full", async () => {
    const { calls, engine, media, shaka } = failingFirst();
    await assert.rejects(engine.attach(media));

    await engine.attach(media);

    assert.equal(calls.count, 2, "the second attach did nothing");
    await engine.load(lesson.source);
    assert.ok(shaka.log.some((line) => line.endsWith(lesson.source.src)));
    await engine.destroy();
  });

  it("is made once more by Try again, which then loads", async () => {
    const { engine, media, shaka } = failingFirst();
    const controller = new PlayerController(engine);
    await assert.rejects(controller.attachMedia(media));
    assert.equal(engine.getSnapshot().error?.code, "ATTACH_FAILED");

    // What "Try again" on the error card does when nothing was loaded.
    await controller.load(lesson);

    assert.equal(engine.getSnapshot().error, null);
    assert.ok(shaka.log.some((line) => line.endsWith(lesson.source.src)));
    await controller.destroy();
  });
});
