/// <reference types="node" />
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import {
  abandonEarlyShakaPreloadSession,
  startEarlyShakaPreload,
} from "../shaka-early-preload";
import { PlayerController } from "../../../react/PlayerController";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "./fakePlayback";

const lesson = (n: number) => ({
  source: { id: `lesson-${n}`, src: `https://x.test/${n}.mpd` },
});

/** "loaded", or "pending" when the load is still waiting after a while. */
const outcome = (load: Promise<void>) =>
  Promise.race([load.then(() => "loaded"), sleep(500).then(() => "pending")]);

describe("PlayerController.stop with the Shaka engine", () => {
  it("leaves an attach still on its way alone, so later loads run", async () => {
    const shaka = createFakeShaka();
    const controller = new PlayerController(
      new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader(50) }),
    );
    const attach = controller.attachMedia(new FakeMedia().asVideo());
    void controller.load(lesson(1));
    await sleep(10);
    void controller.stop();
    const load = controller.load(lesson(9));

    await attach;
    assert.equal(await outcome(load), "loaded");
    assert.ok(shaka.log.some((line) => line.endsWith(lesson(9).source.src)));
    await controller.destroy();
  });

  it("runs overlapping stops in turn, so the next video keeps its stream", async () => {
    const shaka = createFakeShaka();
    const controller = new PlayerController(
      new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() }),
    );
    const media = new FakeMedia();
    await controller.attachMedia(media.asVideo());
    shaka.timing.destroyMs = 60;

    void controller.stop();
    await sleep(20);
    void controller.stop();
    const load = controller.load(lesson(9));

    assert.equal(await outcome(load), "loaded");
    await sleep(100);
    assert.notEqual(media.src, "", "the element was emptied after the load");
    shaka.timing.destroyMs = 0;
    await controller.destroy();
  });

  it("a lesson left while its preload is taking over stays left", async () => {
    const shaka = createFakeShaka();
    const controller = new PlayerController(
      new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() }),
    );
    const media = new FakeMedia();
    await controller.attachMedia(media.asVideo());
    const preloaded = shaka.preload(lesson(9).source);
    shaka.timing.destroyMs = 60;

    void controller.load(lesson(9)).catch(() => undefined);
    await sleep(20);
    void controller.stop();
    const load = controller.load(lesson(10));

    assert.equal(await outcome(load), "loaded");
    await sleep(100);
    assert.notEqual(media.src, "", "the element was emptied after the load");
    assert.ok(preloaded.dead, "the preload's player was left running");
    assert.equal(preloaded.media, null, "it took the element from the new one");
    shaka.timing.destroyMs = 0;
    await controller.destroy();
  });

  it("lets a lesson be prepared again once its player is closed", async () => {
    installFakeElementClasses();
    const shaka = createFakeShaka();
    const prepare = () =>
      startEarlyShakaPreload(lesson(2).source, {
        speculative: true,
        runtimeLoader: shaka.runtimeLoader(),
      });
    const open = async () => {
      const controller = new PlayerController(
        new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() }),
      );
      await controller.attachMedia(new FakeMedia().asVideo());
      await controller.load(lesson(2));
      return controller;
    };

    const first = await open();
    assert.equal(await prepare(), null, "prepared while it was playing");
    // The page swaps its player: the old one must not clear the new one's.
    const second = await open();
    await first.destroy();
    assert.equal(await prepare(), null, "the old player cleared it");
    await second.destroy();
    assert.notEqual(await prepare(), null, "still refused after closing");
    await abandonEarlyShakaPreloadSession({ destroyPlayer: true });
  });

  it("shows a prepared lesson without waiting for the old player to go", async () => {
    installFakeElementClasses();
    const shaka = createFakeShaka();
    const controller = new PlayerController(
      new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() }),
    );
    const first = new FakeMedia();
    const second = new FakeMedia();
    await controller.attachMedia(first.asVideo());
    controller.setStandbyMedia(second.asVideo());
    await controller.load(lesson(1));
    await startEarlyShakaPreload(lesson(9).source, {
      speculative: true,
      runtimeLoader: shaka.runtimeLoader(),
    });
    await sleep(30);
    shaka.timing.destroyMs = 300;

    void controller.stop();
    await sleep(0);
    assert.equal(first.style.visibility, "hidden", "the old picture stayed");
    const started = Date.now();
    const before = shaka.configs.length;
    await controller.load(lesson(9));
    // The prepared segments are dropped by a change of buffering or quality
    // made before the first frame has played.
    const changesBuffering = () =>
      shaka.configs.slice(before).some((config) => "streaming" in config);
    assert.equal(changesBuffering(), false, "configured before playing");
    second.dispatchEvent(new Event("playing"));
    assert.equal(changesBuffering(), true, "the full buffer never came");

    assert.ok(Date.now() - started < 200, "it waited for the teardown");
    await sleep(350);
    assert.equal(first.src, "", "the old element was not emptied");
    assert.equal(first.style.visibility, "");
    shaka.timing.destroyMs = 0;
    await controller.destroy();
  });
});

describe("the filters of a player on its way out", () => {
  /** A lesson whose requests carry its own playback token. */
  const withToken = (n: number) => ({
    source: {
      ...lesson(n).source,
      networking: {
        requestFilter: (request: { headers: Record<string, string> }) => {
          request.headers.token = `token-${n}`;
        },
      },
    },
  });
  const opened: {
    shaka: ReturnType<typeof createFakeShaka>;
    controller: PlayerController;
  }[] = [];
  // Here and not in the tests: one that fails must not leave a timer running.
  afterEach(async () => {
    for (const { shaka, controller } of opened.splice(0)) {
      shaka.timing.destroyMs = 0;
      await controller.destroy();
    }
  });
  const open = async () => {
    installFakeElementClasses();
    const shaka = createFakeShaka();
    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const controller = new PlayerController(engine);
    const test = { shaka, engine, controller };
    opened.push(test);
    return test;
  };
  const prepare = (
    shaka: ReturnType<typeof createFakeShaka>,
    n: number,
    speculative = true,
  ) =>
    startEarlyShakaPreload(withToken(n).source, {
      speculative,
      runtimeLoader: shaka.runtimeLoader(),
    });

  it("a stopped player keeps its token until it is gone, the next has its own", async () => {
    const { shaka, controller } = await open();
    await controller.attachMedia(new FakeMedia().asVideo());
    await controller.load(withToken(1));
    const [old] = shaka.players;
    assert.ok(old);
    shaka.timing.destroyMs = 60;

    void controller.stop();
    await sleep(20);
    assert.deepEqual(await old.networking.requestHeaders(), {
      token: "token-1",
    });
    await controller.load(withToken(9));
    assert.equal(old.networking.requestFilters.size, 0, "never dropped");
    const next = shaka.players.at(-1);
    assert.ok(next && next !== old);
    assert.equal(next.networking.requestFilters.size, 1);
    assert.deepEqual(await next.networking.requestHeaders(), {
      token: "token-9",
    });
  });

  it("a preload the player adopted keeps its token through a stop", async () => {
    const { shaka, controller } = await open();
    await prepare(shaka, 1, false);
    await controller.attachMedia(new FakeMedia().asVideo());
    const [old] = shaka.players;
    assert.ok(old);
    shaka.timing.destroyMs = 40;

    void controller.stop();
    // First the preload is destroyed (40 ms), then its player (40 ms).
    for (const _ of ["preload", "player"]) {
      await sleep(25);
      assert.deepEqual(await old.networking.requestHeaders(), {
        token: "token-1",
      });
    }
    await sleep(150);
    assert.equal(old.networking.requestFilters.size, 0);
  });

  const endings: Record<
    string,
    (test: Awaited<ReturnType<typeof open>>) => Promise<unknown>
  > = {
    "an unload": ({ engine }) => engine.unload(),
    "a detach": ({ engine }) => engine.detach(),
    "a destroy": ({ controller }) => controller.destroy(),
    "a prepared lesson that takes over": async ({ shaka, controller }) => {
      await prepare(shaka, 9);
      return controller.load(withToken(9));
    },
    "a switch to the standby": async ({ shaka, controller }) => {
      controller.setStandbyMedia(new FakeMedia().asVideo());
      await prepare(shaka, 9);
      await sleep(30);
      return controller.load(withToken(9));
    },
  };
  for (const [name, end] of Object.entries(endings)) {
    it(`the token stays through ${name}, and goes with it`, async () => {
      const test = await open();
      const { shaka, controller } = test;
      await controller.attachMedia(new FakeMedia().asVideo());
      await controller.load(withToken(1));
      const [old] = shaka.players;
      assert.ok(old);
      shaka.timing.destroyMs = 100;

      const ended = end(test);
      await sleep(60);
      assert.deepEqual(await old.networking.requestHeaders(), {
        token: "token-1",
      });
      await ended;
      await sleep(120);
      assert.equal(old.networking.requestFilters.size, 0);
    });
  }

  it("a preload nobody opened keeps its token until it is gone", async () => {
    const { shaka } = await open();
    await prepare(shaka, 2);
    const [player] = shaka.players;
    assert.ok(player);
    shaka.timing.destroyMs = 40;
    const gone = abandonEarlyShakaPreloadSession({ destroyPlayer: true });
    await sleep(20);
    assert.deepEqual(await player.networking.requestHeaders(), {
      token: "token-2",
    });
    await gone;
    assert.equal(player.networking.requestFilters.size, 0);
  });
});
