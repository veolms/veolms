import assert from "node:assert/strict";
import { test } from "node:test";
import { fillMachines, LIMITS, planMachines } from "./machines.mjs";

const limits = { target: 100, most: 3 };

test("no files need no machine", () => {
  assert.deepEqual(fillMachines([], {}, limits), []);
});

test("a short list stays on one machine", () => {
  assert.deepEqual(fillMachines(["b", "a"], { a: 40, b: 50 }, limits), [
    ["a", "b"],
  ]);
});

test("a long list is shared out evenly, every file once", () => {
  const seconds = { a: 90, b: 60, c: 50, d: 40, e: 30, f: 10 };
  const machines = fillMachines(Object.keys(seconds), seconds, limits);
  assert.equal(machines.length, 3);
  assert.deepEqual(machines.flat().sort(), Object.keys(seconds));
  const takes = machines.map((m) => m.reduce((s, f) => s + seconds[f], 0));
  assert.ok(Math.max(...takes) <= 100, `uneven: ${takes}`);
});

test("a file not timed yet counts as an average one", () => {
  const machines = fillMachines(["a", "b", "new"], { a: 80, b: 80 }, limits);
  assert.deepEqual(machines, [["a"], ["b"], ["new"]]);
});

test("files that were never timed still run", () => {
  assert.deepEqual(fillMachines(["a", "b"], {}, limits), [["a", "b"]]);
});

test("each kind gets its own machines, and all stay under GitHub's limit", () => {
  const many = (n) => Array.from({ length: n }, (_, i) => `f${i}`);
  const seconds = Object.fromEntries(many(200).map((f) => [f, 600]));
  const machines = planMachines(
    {
      apiUnit: many(200),
      packageUnit: ["p"],
      flows: many(90),
      journeys: many(120),
    },
    seconds,
  );
  const count = (kind) =>
    machines.filter((m) => m.name.startsWith(kind)).length;
  assert.equal(count("unit"), 1);
  assert.equal(count("flows"), LIMITS.flows.most);
  assert.equal(count("browser"), LIMITS.browser.most);
  assert.ok(machines.length <= 16);
  assert.ok(machines.every((m) => m.browser === m.name.startsWith("browser")));
});

test("a change that needs no tests needs no machine", () => {
  const none = { apiUnit: [], packageUnit: [], flows: [], journeys: [] };
  assert.deepEqual(planMachines(none, {}), []);
});
