import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createActiveTime } from "../active-time.ts";

describe("coding time", () => {
  let now = 0;
  const at = (
    active: ReturnType<typeof createActiveTime>,
    s: number,
    f = "a",
  ) => {
    now = s * 1000;
    active.mark(f);
  };

  it("counts between one key and the next, not a break", () => {
    const active = createActiveTime(() => now);
    at(active, 0);
    at(active, 10);
    at(active, 70);
    at(active, 500); // a break
    at(active, 505);
    assert.equal(active.take("a", 900), 75);
    assert.equal(active.take("a", 900), 0);
  });

  it("waiting: the labs with enough gathered to send", () => {
    const active = createActiveTime(() => now);
    at(active, 0);
    at(active, 59);
    assert.deepEqual(active.waiting(60), []);
    at(active, 60);
    assert.deepEqual(active.waiting(60), ["a"]);
    active.take("a", 900);
    assert.deepEqual(active.waiting(60), []);
  });

  it("keeps labs apart, and the time between two labs is nobody's", () => {
    const active = createActiveTime(() => now);
    at(active, 0);
    at(active, 5);
    at(active, 20, "b");
    at(active, 22, "b");
    assert.equal(active.take("a", 900), 5);
    assert.equal(active.take("b", 900), 2);
  });

  it("hands out at most what one upload may claim, and takes back a failed one", () => {
    const active = createActiveTime(() => now);
    for (let s = 0; s <= 100; s += 50) at(active, s);
    assert.equal(active.take("a", 60), 60);
    active.giveBack("a", 60);
    assert.equal(active.take("a", 900), 100);
  });

  it("forgets everything when someone else signs in", () => {
    const active = createActiveTime(() => now);
    at(active, 0);
    at(active, 30);
    active.clear();
    at(active, 40);
    assert.equal(active.take("a", 900), 0);
  });
});
