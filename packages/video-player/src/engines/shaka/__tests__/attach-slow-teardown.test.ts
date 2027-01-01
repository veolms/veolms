/// <reference types="node" />
/**
 * A slow attach is not an attach that never ends, and an engine closed
 * while it let go of its element stays closed.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ShakaVideoEngine } from "../ShakaVideoEngine";
import { createFakeShaka, FakeMedia, sleep } from "./fakePlayback";

const lesson = { id: "lesson-1", src: "https://x.test/1.mpd" };

/** An engine with its player, which lets go of an element in `detachMs`. */
async function withPlayer(detachMs: number) {
  const shaka = createFakeShaka();
  const engine = new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() });
  const media = new FakeMedia();
  await engine.attach(media.asVideo());
  const player = shaka.players[0];
  assert.ok(player);
  // As in Shaka, a detach waits its turn behind an attach under way.
  let attaching: Promise<void> = Promise.resolve();
  const attach = player.attach.bind(player);
  player.attach = (element) => (attaching = attach(element));
  player.detach = async () => {
    await attaching.catch(() => undefined);
    await sleep(detachMs);
  };
  return { shaka, engine, media, player };
}

describe("an attach that ends, behind it a slow teardown", () => {
  it("the next player on the element keeps its source", async () => {
    const { shaka, engine, media } = await withPlayer(600);
    await engine.detach();
    const { players, timing } = shaka;
    timing.attachMs = 800;
    timing.destroyMs = 600;
    engine.attach(media.asVideo()).catch(() => undefined);
    await sleep(30);
    timing.attachMs = 5;

    await engine.detach();
    const playing = engine
      .attach(media.asVideo())
      .then(() => engine.load(lesson));
    playing.catch(() => undefined);
    await sleep(900);

    assert.equal(media.src, `blob:${players.at(-1)?.id}`, "its source is gone");
    assert.equal(players.at(-1)?.loaded, lesson.src);
    timing.destroyMs = 0;
    await engine.destroy();
  });
});

describe("an engine closed while it lets go of its element", () => {
  it("stays closed", async () => {
    const { engine } = await withPlayer(150);
    const letting = engine.detach().catch(() => undefined);
    await engine.destroy();
    assert.equal(engine.getSnapshot().lifecycle, "destroyed");
    await letting;
    assert.equal(engine.getSnapshot().lifecycle, "destroyed");
  });

  it("takes no new element", async () => {
    const { engine } = await withPlayer(150);
    const next = new FakeMedia();
    const attaching = engine.attach(next.asVideo()).then(
      () => "attached",
      () => "refused",
    );
    await engine.destroy();
    assert.equal(await attaching, "refused");
    assert.equal(engine.getSnapshot().lifecycle, "destroyed");
    assert.equal(next.src, "");
  });
});
