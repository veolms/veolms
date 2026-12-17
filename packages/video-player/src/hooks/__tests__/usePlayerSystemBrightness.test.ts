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

/** A screen whose reads and sets are both answered by hand. */
function createManualScreen() {
  const gets: Array<Deferred<number | null>> = [];
  const sets: Array<{ level: number } & Deferred<number | null>> = [];
  const screen: PlayerSystemBrightness = {
    get() {
      const next = deferred<number | null>();
      gets.push(next);
      return next.promise;
    },
    set(level) {
      const next = deferred<number | null>();
      sets.push({ level, ...next });
      return next.promise;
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

  it("keeps the screen's dimming when a read fails after the person swiped", async () => {
    for (const answer of ["reject", "null"] as const) {
      const { controller, player, setFullscreen } = createPlayer();
      const fake = createManualScreen();
      const frames = createFrames();
      const sync = new SystemBrightnessSync(player, fake.screen, {
        scheduleFrame: frames.scheduleFrame,
        warn: silent,
      });
      setFullscreen(true);
      sync.start();
      controller.setBrightness(0.3);
      frames.run();
      if (answer === "reject") fake.gets[0]!.reject(new Error("late"));
      else fake.gets[0]!.resolve(null);
      await flush();
      assert.equal(
        controller.getSnapshot().ui.systemBrightness,
        true,
        `scrim stays off after a late ${answer}`,
      );
      sync.dispose();
    }
  });

  it("shows the newest read when two come back out of order", async () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createManualScreen();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    setFullscreen(true);
    sync.start();
    sync.enterFullscreen();
    fake.gets[1]!.resolve(0.7);
    await flush();
    fake.gets[0]!.resolve(0.2);
    await flush();
    assert.equal(controller.getSnapshot().ui.brightness, 0.7);
    sync.dispose();
  });

  it("sends nothing to the screen once the scrim is back", async () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createManualScreen();
    const frames = createFrames();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    setFullscreen(true);
    sync.start();
    fake.gets[0]!.resolve(0.6);
    await flush();
    // A level chosen in this fullscreen does not take, and the screen
    // cannot be read again: the scrim is back.
    controller.setBrightness(0.4);
    frames.run();
    fake.sets[0]!.reject(new Error("refused"));
    await flush();
    fake.gets[1]!.resolve(null);
    await flush();
    assert.equal(controller.getSnapshot().ui.systemBrightness, false);
    // Back from the background, the scrim alone dims the video.
    sync.pageShown();
    frames.run();
    assert.equal(fake.sets.length, 1);
    sync.dispose();
  });

  it("shows the level the screen took", async () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createManualScreen();
    const frames = createFrames();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    setFullscreen(true);
    sync.start();
    fake.gets[0]!.resolve(0.6);
    await flush();
    controller.setBrightness(0.3);
    frames.run();
    fake.sets[0]!.resolve(0.35);
    await flush();
    assert.equal(controller.getSnapshot().ui.brightness, 0.35);
    sync.dispose();
  });

  it("reads the screen again when a level it was sent did not take", async () => {
    for (const answer of ["reject", "null"] as const) {
      const { controller, player, setFullscreen } = createPlayer();
      const fake = createManualScreen();
      const frames = createFrames();
      const sync = new SystemBrightnessSync(player, fake.screen, {
        scheduleFrame: frames.scheduleFrame,
        warn: silent,
      });
      setFullscreen(true);
      sync.start();
      fake.gets[0]!.resolve(0.6);
      await flush();
      controller.setBrightness(0.3);
      frames.run();
      if (answer === "reject") fake.sets[0]!.reject(new Error("refused"));
      else fake.sets[0]!.resolve(null);
      await flush();
      assert.equal(fake.gets.length, 2, `read again after ${answer}`);
      fake.gets[1]!.resolve(0.6);
      await flush();
      assert.equal(controller.getSnapshot().ui.brightness, 0.6);
      // The same swipe level is sent again.
      controller.setBrightness(0.3);
      frames.run();
      assert.equal(fake.sets.length, 2);
      sync.dispose();
    }
  });

  it("drops a level from the last fullscreen still waiting for its frame", async () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createManualScreen();
    const frames = createFrames();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    setFullscreen(true);
    sync.start();
    fake.gets[0]!.resolve(0.6);
    await flush();
    controller.setBrightness(0.3);
    // Out of fullscreen and in again before the frame ran.
    sync.enterFullscreen();
    frames.run();
    assert.equal(fake.sets.length, 0);
    fake.gets[1]!.resolve(0.8);
    await flush();
    assert.equal(controller.getSnapshot().ui.brightness, 0.8);
    sync.dispose();
  });

  it("does not let a level's late answer replace a newer read", async () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createManualScreen();
    const frames = createFrames();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    setFullscreen(true);
    sync.start();
    fake.gets[0]!.resolve(0.6);
    await flush();
    controller.setBrightness(0.3);
    frames.run();
    sync.enterFullscreen();
    fake.gets[1]!.resolve(0.8);
    await flush();
    fake.sets[0]!.resolve(0.3);
    await flush();
    assert.equal(controller.getSnapshot().ui.brightness, 0.8);
    sync.dispose();
  });

  it("draws no scrim over a screen it dimmed when giving brightness back", async () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createManualScreen();
    const frames = createFrames();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    setFullscreen(true);
    sync.start();
    fake.gets[0]!.resolve(0.6);
    await flush();
    controller.setBrightness(0.4);
    frames.run();
    fake.sets[0]!.resolve(0.4);
    await flush();
    // The next level fails, and so does the read after it.
    controller.setBrightness(0.2);
    frames.run();
    fake.sets[1]!.reject(new Error("refused"));
    await flush();
    fake.gets[1]!.resolve(null);
    await flush();
    const { ui } = controller.getSnapshot();
    assert.equal(ui.systemBrightness, false);
    assert.equal(ui.brightness, MAX_PLAYER_BRIGHTNESS);
    sync.dispose();
  });

  it("draws no scrim at a level it only read when giving brightness back", async () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createManualScreen();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    setFullscreen(true);
    sync.start();
    fake.gets[0]!.resolve(0.6);
    await flush();
    assert.equal(controller.getSnapshot().ui.brightness, 0.6);
    // In fullscreen again, the screen cannot be read.
    sync.enterFullscreen();
    fake.gets[1]!.reject(new Error("gone"));
    await flush();
    const { ui } = controller.getSnapshot();
    assert.equal(ui.systemBrightness, false);
    assert.equal(ui.brightness, MAX_PLAYER_BRIGHTNESS);
    sync.dispose();
  });

  it("drops a level still waiting for its frame on leaving fullscreen", async () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createManualScreen();
    const frames = createFrames();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    setFullscreen(true);
    sync.start();
    fake.gets[0]!.resolve(0.6);
    await flush();
    controller.setBrightness(0.3);
    setFullscreen(false);
    sync.exitFullscreen();
    frames.run();
    assert.equal(fake.sets.length, 0);
    // The next fullscreen starts from the screen's level, as always.
    setFullscreen(true);
    sync.enterFullscreen();
    assert.equal(fake.gets.length, 2);
    sync.dispose();
  });

  it("ignores a read from a fullscreen that is over", async () => {
    for (const answer of ["reject", "null"] as const) {
      const { controller, player, setFullscreen } = createPlayer();
      const fake = createManualScreen();
      const sync = new SystemBrightnessSync(player, fake.screen, {
        scheduleFrame: createFrames().scheduleFrame,
        warn: silent,
      });
      setFullscreen(true);
      sync.start();
      setFullscreen(false);
      sync.exitFullscreen();
      if (answer === "reject") fake.gets[0]!.reject(new Error("late"));
      else fake.gets[0]!.resolve(null);
      await flush();
      assert.equal(
        controller.getSnapshot().ui.systemBrightness,
        true,
        `still the screen's after a late ${answer}`,
      );
      // The next fullscreen reads the screen again.
      setFullscreen(true);
      sync.enterFullscreen();
      assert.equal(fake.gets.length, 2);
      sync.dispose();
    }
  });

  it("gives the scrim back undimmed when the screen's brightness is taken away", async () => {
    const { controller, player, setFullscreen } = createPlayer();
    const fake = createManualScreen();
    const sync = new SystemBrightnessSync(player, fake.screen, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    setFullscreen(true);
    sync.start();
    fake.gets[0]!.resolve(0.3);
    await flush();
    assert.equal(controller.getSnapshot().ui.brightness, 0.3);
    sync.dispose();
    const { ui } = controller.getSnapshot();
    assert.equal(ui.systemBrightness, false);
    assert.equal(ui.brightness, MAX_PLAYER_BRIGHTNESS);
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
