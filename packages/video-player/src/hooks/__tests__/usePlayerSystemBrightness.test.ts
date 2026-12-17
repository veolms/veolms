/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createInitialVideoEngineSnapshot } from "../../core/snapshot";
import type { VideoEngine } from "../../core/VideoEngine";
import { PlayerController } from "../../react/PlayerController";
import {
  MAX_PLAYER_BRIGHTNESS,
  MIN_PLAYER_BRIGHTNESS,
  type PlayerSnapshot,
} from "../../react/playerState";
import {
  SystemBrightnessSync,
  type PlayerSystemBrightness,
  type SystemBrightnessSyncPlayer,
} from "../usePlayerSystemBrightness";

function createStubEngine(): VideoEngine {
  const snapshot = createInitialVideoEngineSnapshot();
  return {
    name: "native",
    async attach() {},
    async detach() {},
    async load() {},
    async unload() {},
    async destroy() {},
    async play() {},
    pause() {},
    seek() {},
    setVolume() {},
    setMuted() {},
    setPlaybackRate() {},
    getCapabilities: () => ({
      browserSupported: true,
      adaptiveStreaming: false,
      drm: false,
      nativeHls: false,
      pictureInPicture: false,
    }),
    getSnapshot: () => snapshot,
    getQualities: () => [],
    selectQuality() {},
    enableAutoQuality() {},
    getAudioTracks: () => [],
    selectAudioTrack() {},
    getTextTracks: () => [],
    selectTextTrack() {},
    on: () => () => undefined,
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A screen whose answers the test gives by hand. */
function createFakeScreen() {
  const gets: Array<Deferred<number | null>> = [];
  const sets: number[] = [];
  const screen: PlayerSystemBrightness = {
    get() {
      const next = deferred<number | null>();
      gets.push(next);
      return next.promise;
    },
    set(level) {
      sets.push(level);
      return Promise.resolve(level);
    },
  };
  return { screen, gets, sets };
}

function createFrames() {
  const queue: Array<() => void> = [];
  return {
    scheduleFrame: (callback: () => void) => {
      queue.push(callback);
      return () => {
        const index = queue.indexOf(callback);
        if (index >= 0) queue.splice(index, 1);
      };
    },
    run() {
      for (const callback of queue.splice(0)) callback();
    },
    get pending() {
      return queue.length;
    },
  };
}

/**
 * A real controller whose snapshot can say it is fullscreen (entering
 * fullscreen for real needs a document).
 */
function createPlayer() {
  const controller = new PlayerController(createStubEngine());
  let fullscreen = false;
  const player: SystemBrightnessSyncPlayer = {
    getSnapshot: (): PlayerSnapshot => {
      const snapshot = controller.getSnapshot();
      return { ...snapshot, ui: { ...snapshot.ui, fullscreen } };
    },
    setSystemBrightnessHandler: (handler) =>
      controller.setSystemBrightnessHandler(handler),
    setSystemBrightnessLevel: (level) =>
      controller.setSystemBrightnessLevel(level),
  };
  return {
    controller,
    player,
    setFullscreen(value: boolean) {
      fullscreen = value;
    },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const silent = () => undefined;

describe("PlayerController system brightness", () => {
  it("keeps the scrim and sends nothing without a handler", () => {
    const controller = new PlayerController(createStubEngine());
    controller.setBrightness(0.4);
    assert.equal(controller.getSnapshot().ui.brightness, 0.4);
    assert.equal(controller.getSnapshot().ui.systemBrightness, false);
    controller.setSystemBrightnessLevel(0.8);
    assert.equal(controller.getSnapshot().ui.brightness, 0.4);
  });

  it("sends the swipe's clamped level to the handler and switches the scrim off", () => {
    const controller = new PlayerController(createStubEngine());
    const sent: number[] = [];
    controller.setSystemBrightnessHandler((level) => sent.push(level));
    assert.equal(controller.getSnapshot().ui.systemBrightness, true);
    controller.setBrightness(0.5);
    controller.setBrightness(0);
    controller.setBrightness(2);
    assert.deepEqual(sent, [0.5, MIN_PLAYER_BRIGHTNESS, MAX_PLAYER_BRIGHTNESS]);
    controller.setSystemBrightnessHandler(null);
    assert.equal(controller.getSnapshot().ui.systemBrightness, false);
  });

  it("takes the screen's level without sending it back", () => {
    const controller = new PlayerController(createStubEngine());
    const sent: number[] = [];
    controller.setSystemBrightnessHandler((level) => sent.push(level));
    controller.setSystemBrightnessLevel(0.37);
    assert.equal(controller.getSnapshot().ui.brightness, 0.37);
    assert.deepEqual(sent, []);
  });
});

describe("SystemBrightnessSync", () => {
  it("starts the swipe from the screen's level on entering fullscreen", async () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createFakeScreen();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    // A level left over from the last fullscreen.
    controller.setBrightness(0.3);
    sync.start();
    assert.equal(fake.gets.length, 0, "no read outside fullscreen");
    setFullscreen(true);
    sync.enterFullscreen();
    fake.gets[0]!.resolve(0.8);
    await flush();
    assert.equal(controller.getSnapshot().ui.brightness, 0.8);
    assert.deepEqual(fake.sets, []);
    sync.dispose();
  });

  it("sends at most one level a frame, the latest", () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createFakeScreen();
    const frames = createFrames();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    sync.start();
    setFullscreen(true);
    controller.setBrightness(0.9);
    controller.setBrightness(0.7);
    controller.setBrightness(0.6);
    assert.equal(frames.pending, 1);
    frames.run();
    assert.deepEqual(fake.sets, [0.6]);
    sync.dispose();
  });

  it("ignores a read that comes back after the person swiped", async () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createFakeScreen();
    const frames = createFrames();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    sync.start();
    setFullscreen(true);
    sync.enterFullscreen();
    controller.setBrightness(0.4);
    frames.run();
    fake.gets[0]!.resolve(0.9);
    await flush();
    assert.equal(controller.getSnapshot().ui.brightness, 0.4);
    sync.dispose();
  });

  it("sets the chosen level again when the page is shown again in fullscreen", async () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createFakeScreen();
    const frames = createFrames();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    sync.start();
    setFullscreen(true);
    sync.enterFullscreen();
    fake.gets[0]!.resolve(0.9);
    await flush();
    controller.setBrightness(0.35);
    frames.run();
    sync.pageShown();
    frames.run();
    assert.deepEqual(fake.sets, [0.35, 0.35]);
    sync.dispose();
  });

  it("reads the screen again when shown with no level chosen, and does nothing outside fullscreen", async () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createFakeScreen();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    sync.start();
    sync.pageShown();
    assert.equal(fake.gets.length, 0);
    setFullscreen(true);
    sync.enterFullscreen();
    fake.gets[0]!.resolve(0.5);
    await flush();
    sync.pageShown();
    fake.gets[1]!.resolve(0.65);
    await flush();
    assert.equal(controller.getSnapshot().ui.brightness, 0.65);
    assert.deepEqual(fake.sets, []);
    sync.dispose();
  });

  it("gives brightness back to the scrim when a read fails or has no answer", async () => {
    for (const answer of ["reject", "null"] as const) {
      const { controller, player, setFullscreen } = createPlayer();
      const fake = createFakeScreen();
      const sync = new SystemBrightnessSync(player, fake.screen, {
        scheduleFrame: createFrames().scheduleFrame,
        warn: silent,
      });
      setFullscreen(true);
      sync.start();
      assert.equal(controller.getSnapshot().ui.systemBrightness, true);
      if (answer === "reject") fake.gets[0]!.reject(new Error("no bridge"));
      else fake.gets[0]!.resolve(null);
      await flush();
      assert.equal(controller.getSnapshot().ui.systemBrightness, false);
      sync.dispose();
    }
  });

  it("gives the scrim back on dispose", () => {
    const { controller, player } = createPlayer();
    const sync = new SystemBrightnessSync(player, createFakeScreen().screen, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    sync.start();
    sync.dispose();
    assert.equal(controller.getSnapshot().ui.systemBrightness, false);
  });
});
