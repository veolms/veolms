import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createPendingSetup, type PendingSetup } from "../pending-setup.ts";

const action: PendingSetup = {
  kind: "course",
  site: "https://a.test",
  courseId: "c",
};
const MINUTE = 60_000;

function setup() {
  const store = new Map<string, unknown>();
  let clock = 1_000_000;
  const pending = createPendingSetup(
    {
      get: <T>(key: string) => store.get(key) as T | undefined,
      update: async (key, value) => void store.set(key, value),
    },
    () => clock,
  );
  return { pending, later: (ms: number) => void (clock += ms) };
}

describe("pending setup", () => {
  it("is taken once", async () => {
    const t = setup();
    await t.pending.set(action);
    assert.deepEqual(t.pending.take(), action);
    assert.equal(t.pending.take(), undefined);
  });

  it("is still there after 9 minutes", async () => {
    const t = setup();
    await t.pending.set(action);
    t.later(9 * MINUTE);
    assert.deepEqual(t.pending.take(), action);
  });

  it("is gone after 10 minutes and a moment", async () => {
    const t = setup();
    await t.pending.set(action);
    t.later(10 * MINUTE + 1);
    assert.equal(t.pending.take(), undefined);
  });

  it("is nothing when nothing was set", () => {
    assert.equal(setup().pending.take(), undefined);
  });
});
