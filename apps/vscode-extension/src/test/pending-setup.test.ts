import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createPendingSetup, type PendingSetup } from "../pending-setup.ts";

const action: PendingSetup = {
  kind: "course",
  site: "https://a.test",
  courseId: "c",
};
const MINUTE = 60_000;
const PICKED = "/work/practice";

function setup(caseInsensitive = false) {
  const store = new Map<string, unknown>();
  let clock = 1_000_000;
  const pending = createPendingSetup(
    {
      get: <T>(key: string) => store.get(key) as T | undefined,
      update: async (key, value) => void store.set(key, value),
    },
    () => clock,
    caseInsensitive,
  );
  return { pending, store, later: (ms: number) => void (clock += ms) };
}

describe("pending setup", () => {
  it("is taken once, by the window that has the picked folder", async () => {
    const t = setup();
    await t.pending.set(action, PICKED);
    assert.deepEqual(t.pending.take([PICKED]), action);
    assert.equal(t.pending.take([PICKED]), undefined);
  });

  it("a start request is taken once by the window that opens the folder", async () => {
    const t = setup();
    await t.pending.set({ kind: "start" }, PICKED);
    assert.equal(t.pending.take(["/other"]), undefined);
    assert.deepEqual(t.pending.take([PICKED]), { kind: "start" });
    assert.equal(t.pending.take([PICKED]), undefined);
  });

  it("is taken by a window whose workspace holds the picked folder", async () => {
    const t = setup();
    await t.pending.set(action, "/work/practice/labs");
    assert.deepEqual(t.pending.take(["/work/practice"]), action);
  });

  it("is left alone, not cleared, by a window with a different folder", async () => {
    const t = setup();
    await t.pending.set(action, PICKED);
    assert.equal(t.pending.take(["/other"]), undefined);
    assert.equal(t.pending.take(["/work/practice-2"]), undefined);
    assert.deepEqual(t.pending.take([PICKED]), action);
  });

  it("ignores letter case in a path when told to (Windows)", async () => {
    const t = setup(true);
    await t.pending.set(action, "/Work/Practice");
    assert.deepEqual(t.pending.take(["/work/practice"]), action);
  });

  it("is still there after 9 minutes", async () => {
    const t = setup();
    await t.pending.set(action, PICKED);
    t.later(9 * MINUTE);
    assert.deepEqual(t.pending.take([PICKED]), action);
  });

  it("is gone after 10 minutes and a moment", async () => {
    const t = setup();
    await t.pending.set(action, PICKED);
    t.later(10 * MINUTE + 1);
    assert.equal(t.pending.take([PICKED]), undefined);
  });

  it("remembers the last folder after the request is taken", async () => {
    const t = setup();
    assert.equal(t.pending.lastFolder(), undefined);
    await t.pending.set(action, PICKED);
    t.pending.take([PICKED]);
    assert.equal(t.pending.lastFolder(), PICKED);
  });

  it("is nothing when nothing was set, as after a cancelled dialog", () => {
    const t = setup();
    assert.equal(t.pending.take([PICKED]), undefined);
    assert.equal(t.store.size, 0);
  });
});
