import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PlaybackWakeLockManager,
  type PlaybackWakeLockSentinel,
} from "../usePlaybackWakeLock";

class FakeWakeLockSentinel implements PlaybackWakeLockSentinel {
  released = false;
  releaseCalls = 0;
  readonly #listeners = new Set<() => void>();

  async release(): Promise<void> {
    this.releaseCalls += 1;
    if (this.released) return;
    this.released = true;
  }

  addEventListener(type: "release", listener: () => void): void {
    if (type === "release") this.#listeners.add(listener);
  }

  removeEventListener(type: "release", listener: () => void): void {
    if (type === "release") this.#listeners.delete(listener);
  }

  triggerSystemRelease(): void {
    this.released = true;
    for (const listener of [...this.#listeners]) listener();
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("PlaybackWakeLockManager", () => {
  it("acquires a screen wake lock on play and releases it on pause", async () => {
    const sentinels: FakeWakeLockSentinel[] = [];
    const notifications: boolean[] = [];

    const manager = new PlaybackWakeLockManager({
      requestWakeLock: async () => {
        const s = new FakeWakeLockSentinel();
        sentinels.push(s);
        return s;
      },
      getVisibilityState: () => "visible",
      subscribeVisibility: () => () => undefined,
      onKeepScreenOnChange: (active) => notifications.push(active),
    });

    manager.setPlaying(true);
    await flushMicrotasks();

    assert.equal(sentinels.length, 1);
    assert.equal(manager.hasActiveSentinel, true);
    assert.deepEqual(notifications, [true]);

    manager.setPlaying(false);
    await flushMicrotasks();

    assert.equal(sentinels[0]?.releaseCalls, 1);
    assert.equal(sentinels[0]?.released, true);
    assert.equal(manager.hasActiveSentinel, false);
    assert.deepEqual(notifications, [true, false]);
    manager.dispose();
  });

  it("releases on visibility hidden and re-acquires when visible again", async () => {
    let visibility: DocumentVisibilityState = "visible";
    let triggerVisibilityChange: () => void = () => undefined;
    const sentinels: FakeWakeLockSentinel[] = [];
    const notifications: boolean[] = [];

    const manager = new PlaybackWakeLockManager({
      requestWakeLock: async () => {
        const s = new FakeWakeLockSentinel();
        sentinels.push(s);
        return s;
      },
      getVisibilityState: () => visibility,
      subscribeVisibility: (listener) => {
        triggerVisibilityChange = listener;
        return () => {
          triggerVisibilityChange = () => undefined;
        };
      },
      onKeepScreenOnChange: (active) => notifications.push(active),
    });

    manager.setPlaying(true);
    await flushMicrotasks();
    assert.equal(sentinels.length, 1);
    assert.equal(manager.hasActiveSentinel, true);

    visibility = "hidden";
    triggerVisibilityChange();
    await flushMicrotasks();
    assert.equal(sentinels[0]?.released, true);
    assert.equal(manager.hasActiveSentinel, false);

    visibility = "visible";
    triggerVisibilityChange();
    await flushMicrotasks();
    assert.equal(sentinels.length, 2);
    assert.equal(manager.hasActiveSentinel, true);
    assert.deepEqual(notifications, [true, false, true]);

    manager.dispose();
    assert.equal(sentinels[1]?.released, true);
  });

  it("cancels an orphaned sentinel if paused or disposed mid-request", async () => {
    let resolveRequest: (value: FakeWakeLockSentinel) => void = () => undefined;
    const manager = new PlaybackWakeLockManager({
      requestWakeLock: () =>
        new Promise<FakeWakeLockSentinel>((resolve) => {
          resolveRequest = resolve;
        }),
      getVisibilityState: () => "visible",
      subscribeVisibility: () => () => undefined,
    });

    manager.setPlaying(true);
    manager.setPlaying(false);

    const lateSentinel = new FakeWakeLockSentinel();
    resolveRequest(lateSentinel);
    await flushMicrotasks();

    assert.equal(lateSentinel.released, true);
    assert.equal(lateSentinel.releaseCalls, 1);
    assert.equal(manager.hasActiveSentinel, false);

    manager.dispose();
  });

  it("recovers cleanly when system releases sentinel or request rejects", async () => {
    let shouldFail = true;
    const sentinels: FakeWakeLockSentinel[] = [];
    const manager = new PlaybackWakeLockManager({
      requestWakeLock: async () => {
        if (shouldFail) throw new Error("NotAllowedError");
        const s = new FakeWakeLockSentinel();
        sentinels.push(s);
        return s;
      },
      getVisibilityState: () => "visible",
      subscribeVisibility: () => () => undefined,
    });

    manager.setPlaying(true);
    await flushMicrotasks();
    assert.equal(manager.hasActiveSentinel, false);

    shouldFail = false;
    manager.setPlaying(true);
    await flushMicrotasks();
    assert.equal(manager.hasActiveSentinel, true);
    assert.equal(sentinels.length, 1);

    sentinels[0]?.triggerSystemRelease();
    assert.equal(manager.hasActiveSentinel, false);

    manager.dispose();
    manager.setPlaying(true);
    await flushMicrotasks();
    assert.equal(sentinels.length, 1);
  });
});
