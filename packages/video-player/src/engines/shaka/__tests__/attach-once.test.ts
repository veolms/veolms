/// <reference types="node" />
/**
 * An attach that was overtaken while it waited (for the Shaka build, or for
 * a preload) leaves its element alone: the element is no longer this
 * engine's, or a newer attach is giving the player to another.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { ShakaVideoEngine } from "../ShakaVideoEngine";
import { createFakeShaka, FakeMedia, sleep } from "./fakePlayback";

describe("an attach overtaken while it waited", () => {
  let engine: ShakaVideoEngine | null = null;
  afterEach(async () => {
    await engine?.destroy().catch(() => undefined);
    engine = null;
  });

  /** An engine that has its player already, and no element. */
  const detached = async () => {
    const shaka = createFakeShaka();
    engine = new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() });
    await engine.attach(new FakeMedia().asVideo());
    await engine.detach();
    return { shaka, engine };
  };

  it("does not touch an element taken away meanwhile", async () => {
    const { engine } = await detached();
    const gone = new FakeMedia();
    const attaching = engine.attach(gone.asVideo()).catch(() => undefined);
    await engine.detach();
    await attaching;
    await sleep(20);
    assert.equal(gone.src, "", "the element taken away got the player");
  });

  it("leaves the player to the newer attach", async () => {
    const { engine, shaka } = await detached();
    const first = new FakeMedia();
    const second = new FakeMedia();
    const overtaken = engine.attach(first.asVideo()).catch(() => undefined);
    await engine.detach();
    await engine.attach(second.asVideo());
    await overtaken;
    await sleep(20);
    assert.equal(first.src, "", "the element left behind got the player");
    assert.equal(second.src, `blob:${shaka.players.at(-1)?.id}`);
    assert.equal(shaka.players.at(-1)?.media, second);
  });

  it("an attach nobody overtook goes on as before", async () => {
    const { engine, shaka } = await detached();
    const media = new FakeMedia();
    await engine.attach(media.asVideo());
    assert.equal(media.src, `blob:${shaka.players.at(-1)?.id}`);
    assert.equal(shaka.players.length, 1, "a player more than before");
  });
});
