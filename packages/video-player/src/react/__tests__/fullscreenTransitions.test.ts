/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createInitialVideoEngineSnapshot } from "../../core/snapshot";
import type { VideoEngine } from "../../core/VideoEngine";
import { PlayerController } from "../PlayerController";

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

describe("PlayerController fullscreen transitions", () => {
  it("handles repeated enter/exit/re-enter cycles and ignores redundant calls", async () => {
    const previousDocument = globalThis.document;
    const listeners = new Map<string, Set<() => void>>();
    let fullscreenElement: Element | null = null;
    let requestCalls = 0;
    let exitCalls = 0;

    const emitDocEvent = (type: string) => {
      for (const listener of listeners.get(type) ?? []) listener();
    };

    const container = {
      requestFullscreen: async () => {
        requestCalls += 1;
        fullscreenElement = container as unknown as Element;
        emitDocEvent("fullscreenchange");
      },
    } as unknown as HTMLDivElement;

    const fakeDocument = {
      fullscreenEnabled: true,
      get fullscreenElement() {
        return fullscreenElement;
      },
      addEventListener(type: string, listener: () => void) {
        const set = listeners.get(type) ?? new Set<() => void>();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener(type: string, listener: () => void) {
        listeners.get(type)?.delete(listener);
      },
      async exitFullscreen() {
        if (!fullscreenElement) {
          throw new TypeError("Document not active");
        }
        exitCalls += 1;
        fullscreenElement = null;
        emitDocEvent("fullscreenchange");
      },
    } as unknown as Document;

    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: fakeDocument,
    });

    const controller = new PlayerController(createStubEngine());
    try {
      controller.setPresentationContainer(container);
      controller.activate();

      // Cycle 1: enter -> exit
      await controller.enterFullscreen();
      assert.equal(controller.getSnapshot().ui.fullscreen, true);
      assert.equal(requestCalls, 1);

      // Redundant enter is a safe no-op.
      await controller.enterFullscreen();
      assert.equal(requestCalls, 1);

      await controller.exitFullscreen();
      assert.equal(controller.getSnapshot().ui.fullscreen, false);
      assert.equal(exitCalls, 1);

      // Redundant exit never calls document.exitFullscreen() on an inactive doc.
      await controller.exitFullscreen();
      assert.equal(exitCalls, 1);

      // Cycle 2 & 3: rapid re-entry toggles via toggleFullscreen()
      await controller.toggleFullscreen();
      assert.equal(controller.getSnapshot().ui.fullscreen, true);
      assert.equal(requestCalls, 2);

      await controller.toggleFullscreen();
      assert.equal(controller.getSnapshot().ui.fullscreen, false);
      assert.equal(exitCalls, 2);

      await controller.enterFullscreen();
      assert.equal(controller.getSnapshot().ui.fullscreen, true);
      assert.equal(requestCalls, 3);
    } finally {
      await controller.destroy();
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: previousDocument,
      });
    }
  });

  it("swaps the page's full screen for the browser's on the next tap, so the landscape lock can follow", async () => {
    const previousDocument = globalThis.document;
    const previousWindow = globalThis.window;
    const attributes = new Set<string>();
    const styleValues = new Map<string, string>();
    const style = {
      getPropertyValue: (name: string) => styleValues.get(name) ?? "",
      getPropertyPriority: () => "",
      setProperty: (name: string, value: string) =>
        void styleValues.set(name, value),
      removeProperty: (name: string) => void styleValues.delete(name),
    };
    let granted = false;
    let requestCalls = 0;
    const doc = {
      fullscreenEnabled: true,
      fullscreenElement: null as unknown,
      documentElement: { style },
      listeners: new Map<string, () => void>(),
      addEventListener(type: string, listener: () => void) {
        doc.listeners.set(type, listener);
      },
      removeEventListener(type: string) {
        doc.listeners.delete(type);
      },
      dispatchEvent: () => true,
    };
    const container = {
      style,
      requestFullscreen: async () => {
        requestCalls += 1;
        if (!granted) throw new TypeError("not a user gesture");
        doc.fullscreenElement = container;
      },
      setAttribute: (name: string) => void attributes.add(name),
      removeAttribute: (name: string) => void attributes.delete(name),
      hasAttribute: (name: string) => attributes.has(name),
      toggleAttribute: (name: string, force?: boolean) =>
        void (force ? attributes.add(name) : attributes.delete(name)),
    } as unknown as HTMLDivElement;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        innerWidth: 390,
        innerHeight: 844,
        addEventListener() {},
        removeEventListener() {},
      },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: doc,
    });

    const controller = new PlayerController(createStubEngine());
    try {
      controller.setPresentationContainer(container);
      controller.activate();

      // The swipe was refused: the page's own full screen stands in.
      await controller.enterFullscreen({ pageFallback: true });
      assert.equal(attributes.has("data-player-page-fullscreen"), true);
      // An upright phone gets the landscape picture as a quarter turn.
      assert.equal(attributes.has("data-player-quarter-turn"), true);

      // A tap the browser still refuses puts the page's full screen back.
      doc.listeners.get("click")?.();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(requestCalls, 2);
      assert.equal(attributes.has("data-player-page-fullscreen"), true);
      assert.equal(controller.getSnapshot().ui.fullscreen, true);
      assert.equal(doc.listeners.has("click"), false);

      // The next swipe is refused again; this tap is granted.
      await controller.exitFullscreen();
      await controller.enterFullscreen({ pageFallback: true });
      granted = true;
      doc.listeners.get("click")?.();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(attributes.has("data-player-page-fullscreen"), false);
      assert.equal(doc.fullscreenElement, container);
    } finally {
      await controller.destroy();
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: previousDocument,
      });
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: previousWindow,
      });
    }
  });

  it("covers the screen with the page's own full screen when the browser refuses one (a swipe the system cancelled), and leaves it again", async () => {
    const previousDocument = globalThis.document;
    const previousWindow = globalThis.window;
    let requestCalls = 0;
    const attributes = new Set<string>();
    const styleValues = new Map<string, string>();
    const style = {
      getPropertyValue: (name: string) => styleValues.get(name) ?? "",
      getPropertyPriority: () => "",
      setProperty: (name: string, value: string) =>
        void styleValues.set(name, value),
      removeProperty: (name: string) => void styleValues.delete(name),
    };
    const container = {
      style,
      requestFullscreen: async () => {
        requestCalls += 1;
        throw new TypeError("API can only be initiated by a user gesture.");
      },
      setAttribute: (name: string) => void attributes.add(name),
      removeAttribute: (name: string) => void attributes.delete(name),
      hasAttribute: (name: string) => attributes.has(name),
      toggleAttribute: (name: string, force?: boolean) =>
        void (force ? attributes.add(name) : attributes.delete(name)),
    } as unknown as HTMLDivElement;

    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        innerWidth: 390,
        innerHeight: 844,
        addEventListener() {},
        removeEventListener() {},
      },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        fullscreenEnabled: true,
        fullscreenElement: null,
        documentElement: { style },
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent: () => true,
      },
    });

    const controller = new PlayerController(createStubEngine());
    try {
      controller.setPresentationContainer(container);
      controller.activate();

      // A plain enter still reports the refusal.
      await assert.rejects(controller.enterFullscreen(), TypeError);
      assert.equal(controller.getSnapshot().ui.fullscreen, false);

      // The swipe asks for the fallback: the page's full screen takes over.
      await controller.enterFullscreen({ pageFallback: true });
      assert.equal(controller.getSnapshot().ui.fullscreen, true);
      assert.equal(attributes.has("data-player-page-fullscreen"), true);

      // And a swipe down leaves it, so the next swipe up works again.
      await controller.exitFullscreen();
      assert.equal(controller.getSnapshot().ui.fullscreen, false);
      assert.equal(attributes.has("data-player-page-fullscreen"), false);

      await controller.enterFullscreen({ pageFallback: true });
      assert.equal(controller.getSnapshot().ui.fullscreen, true);
      assert.equal(requestCalls, 3);
    } finally {
      await controller.destroy();
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: previousDocument,
      });
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: previousWindow,
      });
    }
  });
});
