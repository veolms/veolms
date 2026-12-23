import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createTips, type Moment } from "../tips.ts";

const memento = () => {
  const store = new Map<string, unknown>();
  return {
    get: <T>(key: string) => store.get(key) as T | undefined,
    update: async (key: string, value: unknown) => void store.set(key, value),
  };
};
const lab = (over: Partial<Extract<Moment, { in: "lab" }>> = {}): Moment => ({
  in: "lab",
  phase: "idle",
  runs: 0,
  failed: false,
  win: false,
  hintOpen: false,
  labsOpened: 1,
  ...over,
});
const failed = { phase: "finished", runs: 1, failed: true } as const;
const keys: Moment = { in: "quiz", choices: true };

describe("tips", () => {
  it("gives one at a time, in order: run, wrong, hint, lessons", async () => {
    const tips = createTips(memento());
    assert.deepEqual(tips.for(lab({ runs: 0 })), {
      id: "run",
      text: "Write your code above, then press Run & check.",
    });
    const all = lab({ ...failed, runs: 3, hintOpen: true, labsOpened: 2 });
    assert.equal(
      tips.for(all)?.text,
      "A wrong answer is fine. Read why below, change your code and run again.",
    );
    await tips.done("wrong");
    assert.equal(tips.for(all)?.text, "A hint is open. Look under Help.");
    await tips.done("hint");
    assert.equal(
      tips.for(all)?.text,
      "Press All lessons to see your course again.",
    );
    await tips.done("lessons");
    assert.equal(tips.for(all), undefined);
  });

  it("says nothing where its moment has not come", () => {
    const tips = createTips(memento());
    assert.equal(tips.for(lab({ runs: 1 })), undefined);
    assert.equal(tips.for({ in: "quiz", choices: false }), undefined);
    assert.equal(tips.for(keys)?.text, "You can answer with the keys 1 to 4.");
  });

  it("is quiet after a pass and while a run is on or stopped", () => {
    const tips = createTips(memento());
    assert.equal(
      tips.for(lab({ win: true, runs: 1, labsOpened: 2 })),
      undefined,
    );
    assert.equal(tips.for(lab({ win: true, hintOpen: true })), undefined);
    assert.equal(tips.for(lab({ phase: "running" })), undefined);
    assert.equal(tips.for(lab({ phase: "stopped" })), undefined);
  });

  it("stays gone on this computer until asked for again", async () => {
    const kept = memento();
    const tips = createTips(kept);
    await tips.done("run");
    await tips.done("keys");
    assert.equal(tips.for(lab()), undefined);
    const later = createTips(kept);
    assert.equal(later.for(lab()), undefined);
    assert.equal(later.for(keys), undefined);
    await later.again();
    assert.equal(later.for(lab())?.id, "run");
    assert.equal(later.for(keys)?.id, "keys");
  });

  it("keeps two dones that do not wait for each other", async () => {
    const tips = createTips(memento());
    await Promise.all([tips.done("run"), tips.done("wrong")]);
    assert.equal(tips.for(lab()), undefined);
    assert.equal(tips.for(lab(failed)), undefined);
  });

  it("counts each lab once, also after a reload", async () => {
    const kept = memento();
    const tips = createTips(kept);
    assert.equal(await tips.labOpened("a"), 1);
    assert.equal(await tips.labOpened("a"), 1);
    assert.equal(await tips.labOpened("b"), 2);
    assert.equal(await createTips(kept).labOpened("a"), 2);
    // Only whether there are two is ever asked: the list stops growing.
    assert.equal(await tips.labOpened("c"), 2);
    assert.deepEqual(kept.get<string[]>("veolms.tipsLabs"), ["a", "b"]);
  });
});
