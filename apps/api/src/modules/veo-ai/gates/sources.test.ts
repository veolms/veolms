import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSources } from "./sources.ts";

const lines = [
  { from: 0, to: 60, text: "Hello" },
  { from: 60, to: 120, text: "Timers" },
  { from: 700, to: 800, text: "Promises" },
];
const item = (from?: string, to?: string, index = 0) => ({
  index,
  name: `Question ${index + 1}`,
  source: from && to ? { from, to } : undefined,
});
const messages = (...args: Parameters<typeof checkSources>) =>
  checkSources(...args).map((issue) => `${issue.index}: ${issue.message}`);

await test("a time range in the video, with words in it, is right", () => {
  assert.deepEqual(
    checkSources([item("0:30", "1:10"), item("12:00", "13:20", 1)], lines),
    [],
  );
});

await test("a missing, turned round, too late or silent range is named", () => {
  const found = messages(
    [
      item(undefined, undefined, 0),
      item("1:10", "0:30", 1),
      item("13:00", "15:00", 2),
      item("3:00", "4:00", 3),
      item("soon", "later", 4),
    ],
    lines,
  );
  assert.equal(found.length, 5);
  assert.match(found[0]!, /^0: Question 1 .*which part of the video/u);
  assert.match(found[1]!, /^1: Question 2: .*ends before it starts/u);
  assert.match(found[2]!, /^2: Question 3: .*13:20/u);
  assert.match(found[3]!, /^3: Question 4: nobody speaks/u);
  assert.match(found[4]!, /^4: Question 5: .*12:40/u);
});

await test("without a transcript nothing is written, unless the person asked for it", () => {
  assert.match(messages([item("0:01", "0:02")], [])[0]!, /no transcript yet/u);
  assert.deepEqual(checkSources([item()], [], true), []);
  assert.match(messages([item()], lines, true)[0]!, /has a transcript/u);
});
