/**
 * A big group's ticks, member count and names are read once and shared for a
 * moment; a small group's are read every time.
 */
import assert from "node:assert/strict";
import { beforeEach, it, mock } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { clearAllCaches, configureCaches } from "@veolms/api-core";
import type { DatabaseExecutor as Executor } from "@veolms/database";

import {
  SHARED_GROUP_MIN_MEMBERS,
  sharedGroupPositions,
  sharedMemberCount,
  sharedMemberNames,
} from "./chat.group-counts.ts";

const db = { isTransaction: false } as Executor;
const trx = { isTransaction: true } as Executor;
const BIG = SHARED_GROUP_MIN_MEMBERS;

/** How many are in each group now. */
let members: Record<string, number>;
/** The rooms of each positions query. */
let queries: string[][];
let countReads: number;
let nameReads: number;

async function loadPositions(roomIds: readonly string[]) {
  queries.push([...roomIds]);
  await sleep(5);
  return roomIds.map((roomId) => ({
    room_id: roomId,
    delivered: "9",
    read: "7",
    members: String(members[roomId]),
  }));
}
const positions = (roomIds: string[], executor = db) =>
  sharedGroupPositions(executor, roomIds, loadPositions);
const count = (roomId: string, executor = db) =>
  sharedMemberCount(executor, roomId, async () => {
    countReads += 1;
    await sleep(5);
    return members[roomId]!;
  });
const names = (roomId: string, executor = db) =>
  sharedMemberNames(executor, roomId, 12, async () => {
    nameReads += 1;
    await sleep(5);
    return [{ id: "u1", display_name: "Asha" }];
  });

const many = <T>(ask: () => Promise<T>) =>
  Promise.all(Array.from({ length: 100 }, ask));

beforeEach(() => {
  configureCaches({ enabled: true });
  clearAllCaches();
  members = {
    small: 3,
    other: BIG - 1,
    big: BIG,
    huge: 5_000,
    // Seen by one test only: that a group is big is remembered.
    newBig: BIG,
    newHuge: 5_000,
  };
  queries = [];
  countReads = 0;
  nameReads = 0;
});

void it("reads a small group every time", async () => {
  for (const roomId of ["small", "other"]) {
    await positions([roomId]);
    await count(roomId);
    await names(roomId);
    members[roomId]! -= 1;

    const [row] = await positions([roomId]);
    assert.equal(row!.members, String(members[roomId]));
    assert.equal(await count(roomId), members[roomId]);
    await names(roomId);
  }
  assert.equal(queries.length, 4);
  assert.equal(countReads, 4);
  assert.equal(nameReads, 4);
});

void it("reads a big group once for many callers at the same time", async () => {
  let now = performance.now();
  const clock = mock.method(performance, "now", () => now);
  try {
    // One read tells that it is big.
    await count("big");
    // Its shared answers run out; that it is big is still known.
    now += 31_000;
    await sleep(5);
    countReads = 0;

    await many(() => positions(["big"]));
    await many(() => count("big"));
    await many(() => names("big"));

    assert.equal(queries.length, 1);
    assert.equal(countReads, 1);
    assert.equal(nameReads, 1);
  } finally {
    clock.mock.restore();
  }
});

void it("reads a big group again after the time", async () => {
  let now = performance.now();
  const clock = mock.method(performance, "now", () => now);
  try {
    await positions(["big"]);
    await count("big");
    await names("big");
    members.big = BIG + 50;

    assert.equal((await positions(["big"]))[0]!.members, String(BIG));
    assert.equal(await count("big"), BIG);
    await names("big");
    assert.equal(nameReads, 1);

    now += 31_000;
    await sleep(5);

    assert.equal((await positions(["big"]))[0]!.members, String(BIG + 50));
    assert.equal(await count("big"), BIG + 50);
    await names("big");
    assert.equal(nameReads, 2);
  } finally {
    clock.mock.restore();
  }
});

void it("asks once for all the groups not known to be big", async () => {
  await positions(["small", "newBig", "newHuge", "other"]);
  assert.deepEqual(queries, [["small", "newBig", "newHuge", "other"]]);

  queries = [];
  members.small = 4;
  const rows = await positions(["small", "newBig", "newHuge", "other"]);

  assert.deepEqual(queries, [["small", "other"]]);
  assert.deepEqual(
    Object.fromEntries(rows.map((row) => [row.room_id, row.members])),
    {
      small: "4",
      other: String(BIG - 1),
      newBig: String(BIG),
      newHuge: "5000",
    },
  );
});

void it("never shares inside a transaction", async () => {
  await positions(["big"]);
  await count("big");
  await names("big");
  members.big = BIG + 1;

  assert.equal((await positions(["big"], trx))[0]!.members, String(BIG + 1));
  assert.equal(await count("big", trx), BIG + 1);
  await names("big", trx);
  await names("big", trx);
  assert.equal(nameReads, 3);
});

void it("reads everything every time with caches off", async () => {
  configureCaches({ enabled: false });
  await positions(["big"]);
  await count("big");
  await names("big");
  await positions(["big"]);
  await count("big");
  await names("big");

  assert.equal(queries.length, 2);
  assert.equal(countReads, 2);
  assert.equal(nameReads, 2);

  // Known to be big or not, still one query for all.
  await positions(["big", "small", "huge"]);
  assert.deepEqual(queries.at(-1), ["big", "small", "huge"]);
});

void it("reads a group every time again once it is small", async () => {
  await count("big");
  members.big = BIG - 1;
  configureCaches({ enabled: false });
  await count("big"); // any read corrects it
  configureCaches({ enabled: true });

  countReads = 0;
  await count("big");
  await count("big");
  assert.equal(countReads, 2);
});
