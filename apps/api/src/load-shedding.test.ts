import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EVENT_LOOP_SUSTAINED_SAMPLES,
  nextCapacityState,
  shouldShed,
  sustainedEventLoopDelayMs,
} from "@veolms/api-core";

const limits = {
  cpuFullPercent: 90,
  cpuRoomPercent: 80,
  memoryFullPercent: 90,
  memoryRoomPercent: 80,
  eventLoopFullMs: 200,
  eventLoopRoomMs: 100,
};

function capacityAfter(delaysMs: number[]) {
  let state = { full: false, reason: null as string | null };
  const recent: number[] = [];
  for (const delay of delaysMs) {
    recent.push(delay);
    if (recent.length > EVENT_LOOP_SUSTAINED_SAMPLES) recent.shift();
    state = nextCapacityState(
      state,
      {
        cpuPercent: 40,
        memoryPercent: 50,
        eventLoopDelayMs: sustainedEventLoopDelayMs(recent),
        poolsOverloaded: false,
        draining: false,
      },
      limits,
    );
    if (state.full) return state;
  }
  return state;
}

function lateSecondsAfter(delaysMs: number[]) {
  let late = 0;
  for (const delay of delaysMs) late = delay > 250 ? late + 1 : 0;
  return late;
}

// Production, 10 Dec 2026: at the start of nearly every minute the VM's
// host takes most of the CPU for 2-5 seconds, and every API process is late
// together. Those seconds marked the server full and turned heartbeats away
// with "server busy" every minute.
const minuteStartStall = [20, 30, 900, 1200, 800, 700, 600, 30, 20];

await test("a few-second stall at the start of a minute sheds nothing", () => {
  assert.equal(
    shouldShed({
      lateSeconds: lateSecondsAfter(minuteStartStall),
      poolsOverloaded: false,
    }),
    false,
  );
  // Nor while it is still going on.
  assert.equal(
    shouldShed({
      lateSeconds: lateSecondsAfter(minuteStartStall.slice(0, 7)),
      poolsOverloaded: false,
    }),
    false,
  );
});

await test("a few-second stall does not mark the server full", () => {
  assert.deepEqual(capacityAfter(minuteStartStall), {
    full: false,
    reason: null,
  });
});

await test("a process late for many seconds in a row still sheds and is full", () => {
  const overloaded = Array.from({ length: 10 }, () => 600);
  assert.equal(
    shouldShed({
      lateSeconds: lateSecondsAfter(overloaded),
      poolsOverloaded: false,
    }),
    true,
  );
  assert.deepEqual(capacityAfter(overloaded), {
    full: true,
    reason: "event loop",
  });
});

await test("a full database pool sheds at once", () => {
  assert.equal(shouldShed({ lateSeconds: 0, poolsOverloaded: true }), true);
});
