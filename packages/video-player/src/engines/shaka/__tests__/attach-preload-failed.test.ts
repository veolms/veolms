/// <reference types="node" />
/**
 * The player made ahead for the page's lesson could not take the element:
 * a new player takes over. While the old one is put away the element may be
 * let go of, or the engine closed; no new player is made then.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { setEarlyShakaPreloadSessionForTests } from "../shaka-early-preload";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import { createFakeShaka, FakeMedia, sleep } from "./fakePlayback";

const lesson = { id: "lesson-1", src: "https://x.test/1.mpd" };

describe("a preloaded player that cannot take the element", () => {
  afterEach(() => setEarlyShakaPreloadSessionForTests(null));

  /** An attach that has failed on the preload's player, being put away. */
  const failing = async () => {
    const shaka = createFakeShaka();
    const preloaded = shaka.preload(lesson);
    preloaded.attach = async () => {
      throw new Error("cut off");
    };
    // Not a fixed time: on a busy machine the attach had not begun by then.
    const beingPutAway = new Promise<void>((resolve) => {
      preloaded.destroy = async () => {
        resolve();
        await sleep(50);
        preloaded.dead = true;
      };
    });
    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const media = new FakeMedia();
    const attaching = engine.attach(media.asVideo());
    attaching.catch(() => undefined);
    await beingPutAway;
    assert.equal(
      preloaded.dead,
      false,
      "the old player is still being put away",
    );
    return { shaka, engine, media, attaching, preloaded };
  };

  it("a new player takes over and plays the lesson", async () => {
    const { shaka, engine, media, attaching } = await failing();
    await attaching;
    assert.equal(shaka.players.length, 2);
    assert.equal(media.src, "blob:2");
    await engine.load(lesson);
    assert.equal(shaka.players[1]?.loaded, lesson.src);
    await engine.destroy();
  });

  it("makes no new player for an element let go of meanwhile", async () => {
    const { shaka, engine, media, preloaded } = await failing();
    await engine.detach();
    await sleep(100);
    assert.equal(shaka.players.length, 1, "a player for nobody");
    assert.equal(media.src, "", "the element let go of got a player");
    assert.equal(preloaded.dead, true, "the old player was left behind");
    await engine.destroy();
  });

  it("leaves the player to a newer attach", async () => {
    const { shaka, engine, media } = await failing();
    const other = new FakeMedia();
    await engine.detach();
    await engine.attach(other.asVideo());
    await sleep(100);
    assert.equal(shaka.players.length, 2, "two players were made");
    assert.equal(other.src, "blob:2");
    assert.equal(media.src, "");
    await engine.load(lesson);
    assert.equal(shaka.players[1]?.loaded, lesson.src);
    await engine.destroy();
  });

  it("makes no new player for an engine closed meanwhile", async () => {
    const { shaka, engine, media, preloaded } = await failing();
    await engine.destroy();
    await sleep(100);
    assert.equal(shaka.players.length, 1, "a player for a closed engine");
    assert.equal(media.src, "");
    assert.equal(preloaded.dead, true, "the old player was left behind");
  });
});

describe("an engine closed while an attach waits", () => {
  it("does not give the element to the player being closed", async () => {
    const shaka = createFakeShaka();
    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    await engine.attach(new FakeMedia().asVideo());
    await engine.detach();
    shaka.timing.destroyMs = 50;
    const media = new FakeMedia();
    const attached: unknown[] = [];
    const player = shaka.players[0];
    assert.ok(player);
    const attach = player.attach.bind(player);
    player.attach = async (element) => {
      attached.push(element);
      return attach(element);
    };
    engine.attach(media.asVideo()).catch(() => undefined);
    await engine.destroy();
    await sleep(100);
    assert.deepEqual(attached, [], "the closing player was given an element");
    assert.equal(media.src, "");
  });
});
