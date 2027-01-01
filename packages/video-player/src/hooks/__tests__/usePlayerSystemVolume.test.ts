/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createInitialVideoEngineSnapshot } from "../../core/snapshot";
import type { VideoEngine } from "../../core/VideoEngine";
import { PlayerController } from "../../react/PlayerController";
import {
  SystemVolumeSync,
  type PlayerSystemVolume,
} from "../usePlayerSystemVolume";

interface EngineCalls {
  volumes: number[];
  muted: boolean[];
}

/** An engine whose media never becomes ready: settings wait as pending. */
function createStubEngine(calls: EngineCalls): VideoEngine {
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
    setVolume(volume) {
      calls.volumes.push(volume);
    },
    setMuted(muted) {
      calls.muted.push(muted);
    },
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

function createController() {
  const calls: EngineCalls = { volumes: [], muted: [] };
  return { controller: new PlayerController(createStubEngine(calls)), calls };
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

/** A phone volume whose answers the test gives by hand. */
function createFakeVolume() {
  const gets: Array<Deferred<number | null>> = [];
  const sets: Array<{ level: number } & Deferred<number | null>> = [];
  const listeners = new Set<(level: number) => void>();
  const volume: PlayerSystemVolume = {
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
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
  const emit = (level: number) => {
    for (const listener of listeners) listener(level);
  };
  return { volume, gets, sets, listeners, emit };
}

/** Frames that run only when the test says so. */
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

const flush = () => new Promise((resolve) => setImmediate(resolve));
const silent = () => undefined;

describe("PlayerController system volume", () => {
  it("keeps the element's volume when no system volume is given", () => {
    const { controller } = createController();
    assert.equal(controller.usesSystemVolume(), false);
    controller.setSystemVolumeLevel(0.4);
    assert.equal(controller.getSnapshot().ui.systemVolume, null);
    assert.equal(controller.getUserVolume(), 1);
  });

  it("sends the person's volume to the handler, clamped, and shows it at once", () => {
    const { controller } = createController();
    const sent: number[] = [];
    controller.setSystemVolumeHandler((level) => sent.push(level));
    controller.setUserVolume(0.3);
    controller.setUserVolume(1.4);
    controller.setUserVolume(-1);
    assert.deepEqual(sent, [0.3, 1, 0]);
    assert.equal(controller.getSnapshot().ui.systemVolume, 0);
    assert.equal(controller.getUserVolume(), 0);
    assert.throws(() => controller.setUserVolume(Number.NaN));
  });

  it("rests the element at 1 without unmuting it", async () => {
    const { controller, calls } = createController();
    controller.activate();
    const media = {
      addEventListener() {},
      removeEventListener() {},
    } as unknown as HTMLVideoElement;
    await controller.attachMedia(media);
    controller.setVolume(0.4);
    controller.setMuted(true);
    calls.volumes.length = 0;
    calls.muted.length = 0;

    controller.setSystemVolumeHandler(() => undefined);
    assert.deepEqual(calls.volumes, [1]);
    assert.deepEqual(calls.muted, []);

    controller.setUserVolume(0);
    assert.deepEqual(calls.muted, []);
    // The stub engine never reports the mute back, so the snapshot is
    // unmuted: a raise from a muted player is checked by the swipe instead.
    controller.setUserVolume(0.5);
    assert.deepEqual(calls.volumes, [1]);
    controller.deactivate();
  });

  it("tells the page when the phone's volume is given or taken away", () => {
    const { controller } = createController();
    const events: boolean[] = [];
    controller.onEvent((event) => {
      if (event.type === "systemvolumechange") events.push(event.detail.active);
    });
    controller.setSystemVolumeHandler(() => undefined);
    controller.setSystemVolumeHandler(() => undefined);
    controller.setSystemVolumeHandler(null);
    controller.setSystemVolumeHandler(null);
    assert.deepEqual(events, [true, false]);
  });

  it("counts the person's volume changes, not the phone's answers", () => {
    const { controller } = createController();
    assert.equal(controller.getUserVolumeChanges(), 0);
    controller.setUserVolume(0.5);
    controller.setSystemVolumeHandler(() => undefined);
    controller.setUserVolume(0.3);
    controller.setSystemVolumeLevel(0.33);
    assert.equal(controller.getUserVolumeChanges(), 2);
  });

  it("forgets the phone's level when the handler is taken away", () => {
    const { controller } = createController();
    controller.setSystemVolumeHandler(() => undefined);
    controller.setSystemVolumeLevel(0.25);
    assert.equal(controller.getUserVolume(), 0.25);
    controller.setSystemVolumeHandler(null);
    assert.equal(controller.getSnapshot().ui.systemVolume, null);
    assert.equal(controller.getUserVolume(), 1);
  });
});

describe("SystemVolumeSync", () => {
  it("reads the phone's level on start, subscribed before reading", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    sync.start();
    assert.equal(fake.listeners.size, 1);
    assert.equal(fake.gets.length, 1);
    fake.gets[0]!.resolve(0.4);
    await flush();
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.4);
    sync.dispose();
    assert.equal(fake.listeners.size, 0);
    assert.equal(controller.usesSystemVolume(), false);
  });

  it("sends at most one level a frame, the latest, and shows the level the phone took", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const frames = createFrames();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    sync.start();
    fake.gets[0]!.resolve(0.2);
    await flush();

    controller.showHud("40%", { variant: "swipe-volume", level: 0.4 });
    controller.setUserVolume(0.3);
    controller.setUserVolume(0.4);
    controller.setUserVolume(0.5);
    assert.equal(frames.pending, 1);
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.5);
    frames.run();
    assert.deepEqual(
      fake.sets.map((set) => set.level),
      [0.5],
    );

    fake.sets[0]!.resolve(0.533);
    await flush();
    const { ui } = controller.getSnapshot();
    assert.equal(ui.systemVolume, 0.533);
    assert.equal(ui.hud?.text, "53%");
    assert.equal(ui.hud?.level, 0.533);
    sync.dispose();
  });

  it("drops an answer older than the latest request", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const frames = createFrames();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    sync.start();
    fake.gets[0]!.resolve(0.2);
    await flush();

    controller.setUserVolume(0.3);
    frames.run();
    controller.setUserVolume(0.8);
    frames.run();
    fake.sets[0]!.resolve(0.333);
    await flush();
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.8);
    fake.sets[1]!.resolve(0.8);
    await flush();
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.8);
    sync.dispose();
  });

  it("ignores a read that comes back after the person changed the volume", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const frames = createFrames();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    sync.start();
    controller.setUserVolume(0.7);
    frames.run();
    fake.gets[0]!.resolve(0.1);
    await flush();
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.7);
    sync.dispose();
  });

  it("shows outside changes, with the volume pill only in fullscreen", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    sync.start();
    fake.gets[0]!.resolve(0.5);
    await flush();

    fake.emit(0.6);
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.6);
    assert.equal(controller.getSnapshot().ui.hud, null);
    sync.dispose();

    // In fullscreen (a player whose snapshot says so) the pill shows.
    const fullscreenUi = {
      ...controller.getSnapshot().ui,
      fullscreen: true,
      systemVolume: 0.5,
    };
    const huds: Array<{ text: string; level?: number; variant?: string }> = [];
    const fullscreenPlayer = {
      getSnapshot: () => ({ ...controller.getSnapshot(), ui: fullscreenUi }),
      setSystemVolumeHandler: () => undefined,
      setSystemVolumeLevel: (level: number) => {
        fullscreenUi.systemVolume = level;
      },
      showHud: (text: string, options?: { level?: number; variant?: string }) =>
        huds.push({ text, ...options }),
    };
    const other = createFakeVolume();
    const fullscreenSync = new SystemVolumeSync(
      fullscreenPlayer,
      other.volume,
      { scheduleFrame: createFrames().scheduleFrame, warn: silent },
    );
    fullscreenSync.start();
    other.emit(0.8);
    other.emit(0.8); // the same level again shows nothing new
    assert.deepEqual(huds, [
      { text: "80%", level: 0.8, variant: "swipe-volume" },
    ]);
    fullscreenSync.dispose();
  });

  it("gives the volume back to the element when the first read fails", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    sync.start();
    assert.equal(controller.usesSystemVolume(), true);
    fake.gets[0]!.reject(new Error("no bridge"));
    await flush();
    assert.equal(controller.usesSystemVolume(), false);
    assert.equal(controller.getSnapshot().ui.systemVolume, null);
    sync.dispose();
  });

  it("gives the volume back to the element when the phone has no answer", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    sync.start();
    fake.gets[0]!.resolve(null);
    await flush();
    assert.equal(controller.usesSystemVolume(), false);
    sync.dispose();
  });

  it("stops following the phone once the volume is given back", async () => {
    const huds: string[] = [];
    const ui = {
      ...createController().controller.getSnapshot().ui,
      fullscreen: true,
    };
    let handler: unknown = null;
    const player = {
      getSnapshot: () => ({
        ...createController().controller.getSnapshot(),
        ui,
      }),
      setSystemVolumeHandler: (next: unknown) => {
        handler = next;
      },
      setSystemVolumeLevel: () => undefined,
      showHud: (text: string) => huds.push(text),
    };
    const fake = createFakeVolume();
    const sync = new SystemVolumeSync(player, fake.volume, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    sync.start();
    fake.gets[0]!.resolve(null);
    await flush();
    assert.equal(handler, null);
    assert.equal(fake.listeners.size, 0);
    fake.emit(0.7);
    assert.deepEqual(huds, []);
    sync.dispose();
  });

  it("reads the phone again when a level it was sent did not take", async () => {
    for (const answer of ["null", "reject"] as const) {
      const { controller } = createController();
      const fake = createFakeVolume();
      const frames = createFrames();
      const sync = new SystemVolumeSync(controller, fake.volume, {
        scheduleFrame: frames.scheduleFrame,
        warn: silent,
      });
      sync.start();
      fake.gets[0]!.resolve(0.4);
      await flush();
      controller.setUserVolume(0.9);
      frames.run();
      assert.equal(controller.getSnapshot().ui.systemVolume, 0.9);
      if (answer === "null") fake.sets[0]!.resolve(null);
      else fake.sets[0]!.reject(new Error("refused"));
      await flush();
      assert.equal(fake.gets.length, 2, `read again after ${answer}`);
      fake.gets[1]!.resolve(0.4);
      await flush();
      assert.equal(controller.getSnapshot().ui.systemVolume, 0.4);
      sync.dispose();
    }
  });

  it("does not read again for a failed level when a newer one was asked for", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const frames = createFrames();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    sync.start();
    fake.gets[0]!.resolve(0.4);
    await flush();
    controller.setUserVolume(0.9);
    frames.run();
    controller.setUserVolume(0.7);
    frames.run();
    fake.sets[0]!.resolve(null);
    await flush();
    assert.equal(fake.gets.length, 1);
    fake.sets[1]!.resolve(0.67);
    await flush();
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.67);
    sync.dispose();
  });

  it("drops answers older than a change made outside the page", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const frames = createFrames();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    sync.start();
    // A read answered after a hardware key press.
    fake.emit(0.8);
    fake.gets[0]!.resolve(0.2);
    await flush();
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.8);

    // A level answered after a hardware key press.
    controller.setUserVolume(0.3);
    frames.run();
    fake.emit(0.6);
    fake.sets[0]!.resolve(0.33);
    await flush();
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.6);

    // With nothing in between, the answer is shown.
    sync.refresh();
    fake.gets[1]!.resolve(0.53);
    await flush();
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.53);
    sync.dispose();
  });

  it("keeps following the phone when a later read answered before the first one failed", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    sync.start();
    sync.refresh();
    fake.gets[1]!.resolve(0.6);
    await flush();
    fake.gets[0]!.reject(new Error("slow and failed"));
    await flush();
    assert.equal(controller.usesSystemVolume(), true);
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.6);
    sync.dispose();
  });

  it("does nothing more once the volume is given back", async () => {
    const huds: string[] = [];
    const ui = {
      ...createController().controller.getSnapshot().ui,
      hud: { id: 1, text: "50%", variant: "volume" as const, level: 0.5 },
    };
    const player = {
      getSnapshot: () => ({
        ...createController().controller.getSnapshot(),
        ui,
      }),
      setSystemVolumeHandler: () => undefined,
      setSystemVolumeLevel: () => undefined,
      showHud: (text: string) => huds.push(text),
    };
    const fake = createFakeVolume();
    const sync = new SystemVolumeSync(player, fake.volume, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    sync.start();
    sync.refresh();
    fake.gets[0]!.resolve(null);
    await flush();
    // A late answer and a later refresh show and read nothing.
    fake.gets[1]!.resolve(0.6);
    await flush();
    sync.refresh();
    assert.deepEqual(huds, []);
    assert.equal(fake.gets.length, 2);
    sync.dispose();
  });

  it("goes back to the phone's last level when a level and the read after it both fail", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const frames = createFrames();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    sync.start();
    fake.gets[0]!.resolve(0.4);
    await flush();
    controller.setUserVolume(0.9);
    frames.run();
    fake.sets[0]!.reject(new Error("refused"));
    await flush();
    fake.gets[1]!.resolve(null);
    await flush();
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.4);
    sync.dispose();
  });

  it("corrects a showing volume pill when going back to the phone's last level", async () => {
    for (const pillShowing of [true, false]) {
      const huds: Array<{ text: string; level?: number }> = [];
      const ui = {
        ...createController().controller.getSnapshot().ui,
        hud: pillShowing
          ? { id: 1, text: "90%", variant: "swipe-volume" as const, level: 0.9 }
          : null,
      };
      const player = {
        getSnapshot: () => ({
          ...createController().controller.getSnapshot(),
          ui,
        }),
        setSystemVolumeHandler: () => undefined,
        setSystemVolumeLevel: () => undefined,
        showHud: (text: string, options?: { level?: number }) =>
          huds.push({ text, level: options?.level }),
      };
      const fake = createFakeVolume();
      const frames = createFrames();
      const sync = new SystemVolumeSync(player, fake.volume, {
        scheduleFrame: frames.scheduleFrame,
        warn: silent,
      });
      sync.start();
      fake.gets[0]!.resolve(0.4);
      await flush();
      huds.length = 0;
      // A later read with no answer goes back to the phone's last level.
      sync.refresh();
      fake.gets[1]!.resolve(null);
      await flush();
      assert.deepEqual(
        huds,
        pillShowing ? [{ text: "40%", level: 0.4 }] : [],
        pillShowing ? "pill corrected" : "no pill shown",
      );
      sync.dispose();
    }
  });

  it("does not let an older read's late answer replace a newer one", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    sync.start();
    sync.refresh();
    fake.gets[1]!.resolve(0.6);
    await flush();
    fake.gets[0]!.resolve(0.2);
    await flush();
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.6);
    sync.dispose();
  });

  it("gives the volume back when the phone never answered anything", async () => {
    for (const answer of ["null", "reject"] as const) {
      const { controller } = createController();
      const fake = createFakeVolume();
      const frames = createFrames();
      const sync = new SystemVolumeSync(controller, fake.volume, {
        scheduleFrame: frames.scheduleFrame,
        warn: silent,
      });
      sync.start();
      // A move before the first read answers: that read's failure does not
      // count, then the level and the read after it fail too.
      controller.setUserVolume(0.4);
      frames.run();
      fake.gets[0]!.resolve(null);
      await flush();
      if (answer === "null") fake.sets[0]!.resolve(null);
      else fake.sets[0]!.reject(new Error("refused"));
      await flush();
      fake.gets[1]!.resolve(null);
      await flush();
      assert.equal(controller.usesSystemVolume(), false, `after ${answer}`);
      controller.setUserVolume(0.7);
      frames.run();
      assert.equal(fake.sets.length, 1);
      sync.dispose();
    }
  });

  it("keeps the phone's volume when it was heard from before such failures", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const frames = createFrames();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    sync.start();
    fake.emit(0.5);
    controller.setUserVolume(0.4);
    frames.run();
    fake.gets[0]!.resolve(null);
    await flush();
    fake.sets[0]!.resolve(null);
    await flush();
    fake.gets[1]!.resolve(null);
    await flush();
    assert.equal(controller.usesSystemVolume(), true);
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.5);
    sync.dispose();
  });

  it("reads again on refresh (entering fullscreen)", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    sync.start();
    fake.gets[0]!.resolve(0.5);
    await flush();
    sync.refresh();
    fake.gets[1]!.resolve(0.2);
    await flush();
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.2);
    sync.dispose();
  });

  it("keeps a hardware key's level over a level still waiting for its frame", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const frames = createFrames();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    sync.start();
    fake.gets[0]!.resolve(0.2);
    await flush();

    controller.setUserVolume(0.3);
    fake.emit(0.8);
    frames.run();
    assert.equal(fake.sets.length, 0);
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.8);

    // A request made after the outside change is still sent.
    controller.setUserVolume(0.5);
    frames.run();
    assert.deepEqual(
      fake.sets.map((set) => set.level),
      [0.5],
    );
    fake.sets[0]!.resolve(0.5);
    await flush();
    assert.equal(controller.getSnapshot().ui.systemVolume, 0.5);
    sync.dispose();
  });

  it("corrects a showing volume pill when the phone is read after a failed level", async () => {
    const { controller } = createController();
    const fake = createFakeVolume();
    const frames = createFrames();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    sync.start();
    fake.gets[0]!.resolve(0.4);
    await flush();
    controller.setUserVolume(0.9);
    controller.showHud("90%", { variant: "swipe-volume", level: 0.9 });
    frames.run();
    fake.sets[0]!.resolve(null);
    await flush();
    fake.gets[1]!.resolve(0.4);
    await flush();
    const { ui } = controller.getSnapshot();
    assert.equal(ui.systemVolume, 0.4);
    assert.equal(ui.hud?.text, "40%");
    assert.equal(ui.hud?.level, 0.4);
    sync.dispose();

    // With no pill showing, a read shows none.
    const other = createController().controller;
    const again = createFakeVolume();
    const againSync = new SystemVolumeSync(other, again.volume, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    againSync.start();
    again.gets[0]!.resolve(0.4);
    await flush();
    assert.equal(other.getSnapshot().ui.hud, null);
    againSync.dispose();
  });

  it("keeps following the phone when a failed first read comes after a change", async () => {
    const outside = createController().controller;
    const first = createFakeVolume();
    const outsideSync = new SystemVolumeSync(outside, first.volume, {
      scheduleFrame: createFrames().scheduleFrame,
      warn: silent,
    });
    outsideSync.start();
    first.emit(0.8);
    first.gets[0]!.reject(new Error("late"));
    await flush();
    assert.equal(outside.usesSystemVolume(), true);
    assert.equal(outside.getSnapshot().ui.systemVolume, 0.8);
    outsideSync.dispose();

    const { controller } = createController();
    const fake = createFakeVolume();
    const frames = createFrames();
    const sync = new SystemVolumeSync(controller, fake.volume, {
      scheduleFrame: frames.scheduleFrame,
      warn: silent,
    });
    sync.start();
    controller.setUserVolume(0.7);
    frames.run();
    fake.gets[0]!.resolve(null);
    await flush();
    assert.equal(controller.usesSystemVolume(), true);
    sync.dispose();
  });
});
