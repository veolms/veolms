import assert from "node:assert/strict";
import { test } from "node:test";

import {
  capacityThresholds,
  nextCapacityState,
  sustainedEventLoopDelayMs,
  type CapacitySample,
  type CapacityState,
} from "@veolms/api-core";

const limits = capacityThresholds({
  CAPACITY_CPU_FULL_PERCENT: 80,
  CAPACITY_CPU_ROOM_PERCENT: 65,
  CAPACITY_MEMORY_FULL_PERCENT: 85,
  CAPACITY_MEMORY_ROOM_PERCENT: 75,
});
const room: CapacityState = { full: false, reason: null };
const quiet: CapacitySample = {
  cpuPercent: 30,
  memoryPercent: 40,
  eventLoopDelayMs: 10,
  poolsOverloaded: false,
  draining: false,
};

await test("a quiet server has room", () => {
  assert.deepEqual(nextCapacityState(room, quiet, limits), room);
});

await test("it is full from 80% CPU, 85% memory or a 200 ms late event loop", () => {
  assert.deepEqual(
    nextCapacityState(room, { ...quiet, cpuPercent: 80 }, limits),
    {
      full: true,
      reason: "cpu",
    },
  );
  assert.equal(
    nextCapacityState(room, { ...quiet, cpuPercent: 79 }, limits).full,
    false,
  );
  assert.equal(
    nextCapacityState(room, { ...quiet, memoryPercent: 85 }, limits).reason,
    "memory",
  );
  assert.equal(
    nextCapacityState(room, { ...quiet, eventLoopDelayMs: 250 }, limits).reason,
    "event loop",
  );
});

await test("a full server has room again only below the lower levels", () => {
  const full = nextCapacityState(room, { ...quiet, cpuPercent: 90 }, limits);
  // Between the levels it stays full: no flipping around 80%.
  assert.equal(
    nextCapacityState(full, { ...quiet, cpuPercent: 75 }, limits).full,
    true,
  );
  assert.equal(
    nextCapacityState(full, { ...quiet, cpuPercent: 65 }, limits).full,
    true,
  );
  assert.deepEqual(
    nextCapacityState(full, { ...quiet, cpuPercent: 64 }, limits),
    room,
  );
  // Every signal must be back under its room level.
  assert.equal(
    nextCapacityState(
      full,
      { ...quiet, cpuPercent: 50, memoryPercent: 80 },
      limits,
    ).reason,
    "memory",
  );
});

await test("draining or a database pool with a queue is full at once", () => {
  assert.deepEqual(
    nextCapacityState(room, { ...quiet, draining: true }, limits),
    {
      full: true,
      reason: "draining",
    },
  );
  assert.equal(
    nextCapacityState(room, { ...quiet, poolsOverloaded: true }, limits).reason,
    "database pool",
  );
  const drained = nextCapacityState(room, { ...quiet, draining: true }, limits);
  assert.deepEqual(nextCapacityState(drained, quiet, limits), room);
});

await test("room levels are always below full levels", () => {
  const odd = capacityThresholds({
    CAPACITY_CPU_FULL_PERCENT: 70,
    CAPACITY_CPU_ROOM_PERCENT: 90,
    CAPACITY_MEMORY_FULL_PERCENT: 80,
    CAPACITY_MEMORY_ROOM_PERCENT: 80,
  });
  assert.equal(odd.cpuRoomPercent, 65);
  assert.equal(odd.memoryRoomPercent, 75);
});

await test("a server that cannot reach the database boss is full, and has room once it can", () => {
  const cutOff = nextCapacityState(
    room,
    { ...quiet, bossUnreachable: true },
    limits,
  );
  assert.deepEqual(cutOff, { full: true, reason: "database boss unreachable" });
  assert.deepEqual(
    nextCapacityState(cutOff, { ...quiet, bossUnreachable: false }, limits),
    room,
  );
});

await test("one slow second does not make a server full; eight in a row do", () => {
  const judge = (recentMs: number[]) =>
    nextCapacityState(
      room,
      { ...quiet, eventLoopDelayMs: sustainedEventLoopDelayMs(recentMs) },
      limits,
    );
  const onTime = [20, 20, 20, 20, 20, 20, 20];
  // Seen on idle production servers about once a minute (210-310 ms).
  assert.deepEqual(judge([...onTime, 300]), room);
  assert.deepEqual(judge([300, 20, 300, 300, 300, 300, 300, 300]), room);
  assert.deepEqual(judge([250, 300, 280, 300, 260, 300, 290, 310]), {
    full: true,
    reason: "event loop",
  });
  // Just started: too few samples to say.
  assert.equal(sustainedEventLoopDelayMs([500, 500]), 0);
});

await test("a server full by its event loop has room again after one on-time second", () => {
  const full: CapacityState = { full: true, reason: "event loop" };
  assert.deepEqual(
    nextCapacityState(
      full,
      { ...quiet, eventLoopDelayMs: sustainedEventLoopDelayMs([300, 300, 40]) },
      limits,
    ),
    room,
  );
});
