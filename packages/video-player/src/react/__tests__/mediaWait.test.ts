/// <reference types="node" />
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import {
  createFakeShaka,
  FakeMedia,
  sleep,
} from "../../engines/shaka/__tests__/fakePlayback";
import { getEarlyShakaPreloadSession } from "../../engines/shaka/shaka-early-preload";
import { ShakaVideoEngine } from "../../engines/shaka/ShakaVideoEngine";
import { PlayerController } from "../PlayerController";

const lesson = { source: { id: "lesson-1", src: "https://x.test/1.mpd" } };

/** "loaded", or "pending" when the load is still waiting after a while. */
const outcome = (load: Promise<void>) =>
  Promise.race([load.then(() => "loaded"), sleep(300).then(() => "pending")]);

/**
 * A player in the page whose first attach waits until `arrive` is called
 * (its library on a line that stands still); a later attach does not wait.
 */
function startHeldPlayer({ connected = true } = {}) {
  const shaka = createFakeShaka();
  let arrive = () => {};
  const held = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  let asked = 0;
  const controller = new PlayerController(
    new ShakaVideoEngine({
      runtimeLoader: async () => {
        asked += 1;
        if (asked === 1) await held;
        return shaka.runtimeLoader()();
      },
    }),
  );
  const media = Object.assign(new FakeMedia(), { isConnected: connected });
  void controller.attachMedia(media.asVideo()).catch(() => undefined);
  return { controller, shaka, arrive };
}

/** `seconds` pass on the page, seen or (`hidden`) in a background tab. */
function pass(seconds: number, { hidden = false } = {}) {
  const page = globalThis as { document?: unknown };
  const before = page.document;
  if (hidden) page.document = { visibilityState: "hidden" };
  try {
    for (let second = 0; second < seconds; second += 1) mock.timers.tick(1000);
  } finally {
    page.document = before;
  }
}

describe("a load that waits for the video element", () => {
  beforeEach(() => mock.timers.enable({ apis: ["setInterval"] }));
  afterEach(() => mock.timers.reset());

  it("says so after 10 seconds, and trying again attaches and loads", async () => {
    const { controller, shaka } = startHeldPlayer();
    const first = controller.load(lesson);
    await sleep(10);

    pass(9);
    assert.equal(controller.getSnapshot().media.error, null, "said too early");
    pass(1);
    assert.equal(
      controller.getSnapshot().media.error?.code,
      "MEDIA_ATTACH_TIMEOUT",
    );

    // What "Try again" on the error card does when nothing was loaded.
    const again = controller.load(lesson);
    assert.equal(await outcome(again), "loaded");
    assert.equal(controller.getSnapshot().media.error, null);
    assert.ok(shaka.log.some((line) => line.endsWith(lesson.source.src)));
    assert.equal(await outcome(first), "loaded", "the first load was left");
    await controller.destroy();
  });

  it("leaves the new attach alone when the old one ends after all", async () => {
    const { controller, shaka, arrive } = startHeldPlayer();
    void controller.load(lesson).catch(() => undefined);
    await sleep(10);
    pass(10);
    await controller.load(lesson);
    let detached = 0;
    for (const player of shaka.players) {
      player.detach = async () => {
        detached += 1;
      };
    }

    arrive();
    await sleep(50);

    assert.equal(detached, 0, "the playing video lost its element");
    await controller.destroy();
  });

  it("plays by itself when a slow attach ends after the message", async () => {
    const { controller, arrive } = startHeldPlayer();
    const load = controller.load(lesson);
    await sleep(10);
    pass(10);
    assert.notEqual(controller.getSnapshot().media.error, null);

    arrive();

    assert.equal(await outcome(load), "loaded");
    assert.equal(controller.getSnapshot().media.error, null);
    await controller.destroy();
  });

  it("does not count the time the page is in a background tab", async () => {
    const { controller, arrive } = startHeldPlayer();
    const load = controller.load(lesson);
    await sleep(10);

    pass(9);
    pass(60, { hidden: true });
    assert.equal(controller.getSnapshot().media.error, null);
    pass(1);
    assert.notEqual(controller.getSnapshot().media.error, null);

    arrive();
    await load;
    await controller.destroy();
  });

  it("says nothing while there is no element in the page", async () => {
    const { controller, arrive } = startHeldPlayer({ connected: false });
    const load = controller.load(lesson);
    await sleep(10);

    pass(60);

    assert.equal(controller.getSnapshot().media.error, null);
    arrive();
    await load;
    await controller.destroy();
  });

  it("makes one player when the old attach ends beside the new one", async () => {
    const { controller, shaka, arrive } = startHeldPlayer();
    // A lesson prepared ahead that this player does not take over: both
    // attaches put it away first, and the old one ends while the new waits.
    shaka.preload(lesson.source);
    Object.assign(getEarlyShakaPreloadSession()!, {
      standby: true,
      preloadPromise: Promise.resolve({ destroy: () => sleep(40) }),
    });
    void controller.load(lesson).catch(() => undefined);
    await sleep(10);
    pass(10);

    const again = controller.load(lesson);
    await sleep(10);
    arrive();
    await again;
    await sleep(100);

    const [, ...made] = shaka.players;
    assert.equal(made.length, 1, "two players were given the one element");
    await controller.destroy();
  });

  it("ends with a stop: no message for a lesson that was left", async () => {
    const { controller, arrive } = startHeldPlayer();
    void controller.load(lesson).catch(() => undefined);
    await sleep(10);
    pass(9);

    await controller.stop();
    pass(5);
    assert.equal(controller.getSnapshot().media.error, null);

    // The next lesson's wait is counted from its own start.
    const next = controller.load(lesson);
    await sleep(10);
    pass(9);
    assert.equal(controller.getSnapshot().media.error, null, "seconds kept");
    pass(1);
    assert.notEqual(controller.getSnapshot().media.error, null);

    await controller.stop();
    assert.equal(controller.getSnapshot().media.error, null, "card kept");
    arrive();
    await next;
    await controller.destroy();
  });

  it("starts the 10 seconds anew for the next wait", async () => {
    const { controller, arrive } = startHeldPlayer();
    const load = controller.load(lesson);
    await sleep(10);
    pass(9);
    arrive();
    await load;

    // The page gives the player another element, which attaches at once.
    const next = Object.assign(new FakeMedia(), { isConnected: true });
    const attach = controller.attachMedia(next.asVideo());
    const second = controller.load(lesson);
    pass(2);

    assert.equal(controller.getSnapshot().media.error, null);
    await attach;
    await second;
    await controller.destroy();
  });
});
