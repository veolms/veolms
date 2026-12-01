// Run: node --test apps/web/src/lib/lessonSwitchHold.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

const page = new EventTarget();
Object.assign(globalThis, { document: page, window: globalThis });

const { afterLessonSwitch, noteLessonSwitch } =
  await import("./scheduleWarmUp.ts");

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function settledWithin(ms: number): Promise<boolean> {
  let settled = false;
  void afterLessonSwitch().then(() => {
    settled = true;
  });
  await wait(ms);
  return settled;
}

function video(type: string, standby = false): void {
  const event = new Event(type);
  Object.defineProperty(event, "target", {
    value: { hasAttribute: () => standby },
  });
  page.dispatchEvent(event);
}

test("holds nothing when no lesson was picked", async () => {
  assert.equal(await settledWithin(5), true);
});

test("holds until the new video's first frame", async () => {
  noteLessonSwitch();
  assert.equal(await settledWithin(20), false);
  video("loadeddata", true); // the hidden player's
  video("playing"); // the old video going on
  assert.equal(await settledWithin(20), false);
  video("loadeddata");
  assert.equal(await settledWithin(5), true);
});

test("a video that fails, or plays a moment later, ends the hold", async () => {
  noteLessonSwitch();
  video("error");
  assert.equal(await settledWithin(5), true);
  noteLessonSwitch();
  await wait(280);
  video("playing");
  assert.equal(await settledWithin(5), true);
});

test("gives up after a moment, and a second pick replaces the first", async () => {
  noteLessonSwitch();
  const first = afterLessonSwitch();
  noteLessonSwitch();
  await first;
  assert.equal(await settledWithin(1_000), false);
  assert.equal(await settledWithin(700), true);
});
