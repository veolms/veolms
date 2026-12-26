import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createLabWidth, createShowStrip, widenSteps } from "../lab-width.ts";

const small = { width: 290, windowWidth: 1452 };

function memento() {
  const kept = new Map<string, unknown>();
  return {
    kept,
    get: <T>(k: string) => kept.get(k) as T | undefined,
    update: async (k: string, v: unknown) => void kept.set(k, v),
  };
}

function setup(state = memento(), fail?: string, zoom = 0) {
  const ran: string[] = [];
  const logged: string[] = [];
  const width = createLabWidth({
    state,
    zoom: () => zoom,
    run: async (command, ...args) => {
      ran.push([command, ...args].join(" "));
      if (command === fail) throw new Error("nope");
    },
    log: (line) => void logged.push(line),
  });
  return { width, ran, logged, state };
}

const SIZE = "workbench.action.increaseViewSize";

describe("how far the lab panel is widened", () => {
  it("goes to 640px or 44% of the window, in 60px presses", () => {
    assert.equal(widenSteps(290, 1452), 6);
    assert.equal(widenSteps(290, 1000), 3);
    assert.equal(widenSteps(650, 1452), 0);
  });

  it("presses nothing for a width that cannot be real", () => {
    assert.equal(widenSteps(20, 1452), 0);
    assert.equal(widenSteps(290, 290), 0);
  });
});

describe("widening the lab panel", () => {
  it("shows the small view, presses, and hides it", async () => {
    const t = setup();
    await t.width.widen(small);
    assert.deepEqual(t.ran, [
      "setContext veolms.makingRoom true",
      "veolms.room.focus",
      ...Array(6).fill(SIZE),
      "setContext veolms.makingRoom false",
    ]);
  });

  it("allows for a zoomed window, whose own width does not shrink", async () => {
    const t = setup(memento(), undefined, 2);
    await t.width.widen(small);
    assert.equal(t.ran.filter((c) => c === SIZE).length, 3);
  });

  it("does it once, also after a reload", async () => {
    const t = setup();
    await t.width.widen(small);
    const ran = t.ran.length;
    await t.width.widen(small);
    assert.equal(t.ran.length, ran);
    const again = setup(t.state);
    await again.width.widen(small);
    assert.deepEqual(again.ran, []);
  });

  it("waits for a real size before it counts as done", async () => {
    const t = setup();
    await t.width.widen(undefined);
    await t.width.widen({ width: 20, windowWidth: 1452 });
    assert.deepEqual(t.ran, []);
    assert.equal(t.state.kept.size, 0);
  });

  it("a window too small to widen in does not count as done", async () => {
    const t = setup();
    await t.width.widen({ width: 290, windowWidth: 683 });
    assert.deepEqual(t.ran, []);
    assert.equal(t.state.kept.size, 0);
    await t.width.widen(small);
    assert.equal(t.ran.filter((c) => c === SIZE).length, 6);
  });

  it("when a command fails, hides the small view, throws nothing and never tries again", async () => {
    const t = setup(memento(), SIZE);
    await t.width.widen(small);
    assert.equal(t.ran.at(-1), "setContext veolms.makingRoom false");
    assert.equal(t.logged.length, 1);
    const again = setup(t.state);
    await again.width.widen(small);
    assert.deepEqual(again.ran, []);
  });
});

describe("showing the lab panel", () => {
  it("shows the view, widens it, then gives the keyboard back to the code", async () => {
    const did: string[] = [];
    await createShowStrip({
      run: async (c) => void did.push(c),
      size: async () => (did.push("size"), small),
      widen: async (s) => void did.push(`widen ${s?.width}`),
    })();
    assert.deepEqual(did, [
      "veolms.strip.focus",
      "size",
      "widen 290",
      "workbench.action.focusActiveEditorGroup",
    ]);
  });
});
