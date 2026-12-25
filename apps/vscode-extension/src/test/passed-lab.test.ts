import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { EditorOutline } from "@veolms/contracts";

import { createPassedLab } from "../passed-lab.ts";

const setup = (kept = new Map<string, unknown>()) => {
  let told = 0;
  const passed = createPassedLab(
    {
      get: <T>(key: string) => kept.get(key) as T | undefined,
      update: async (key: string, value: unknown) => void kept.set(key, value),
    },
    () => void told++,
  );
  return { passed, kept, told: () => told };
};
const outline = (...done: boolean[]) =>
  ({
    sections: [
      {
        // A lesson of an older server has no labs at all.
        lessons: [{}, { labs: done.map((d) => ({ done: d })) }],
      },
    ],
  }) as unknown as EditorOutline;

describe("Get started's last step", () => {
  it("a partial result and a total of 0 do not count", () => {
    const t = setup();
    t.passed.result(1, 2);
    t.passed.result(0, 0);
    assert.equal(t.told(), 0);
    assert.equal(t.kept.size, 0);
  });

  it("a full confirmed result does, and is remembered", () => {
    const t = setup();
    t.passed.result(2, 2);
    assert.equal(t.told(), 1);
    assert.equal(setup(t.kept).told(), 1);
  });

  it("an outline with one done lab does, one with none does not", () => {
    const t = setup();
    t.passed.outline(outline(false, false));
    assert.equal(t.told(), 0);
    t.passed.outline(outline(false, true));
    assert.equal(t.told(), 1);
    assert.equal(setup(t.kept).told(), 1);
  });
});
