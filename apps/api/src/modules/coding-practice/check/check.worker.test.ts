import assert from "node:assert/strict";
import { test } from "node:test";
import { retryDelayMs } from "./check-runner.ts";
import { sweepStuckChecks, type CheckStore } from "./check.worker.ts";

const HOUR = 3600_000;

/** An in-memory stand-in for the claim: a row is taken once until its lease or retry time passes. */
function fakeStore(rows: { id: string; received_at: Date; due: Date }[]) {
  const finished: string[] = [];
  const gaveUp: string[] = [];
  const store: CheckStore = {
    async claim(now) {
      const row = rows.find((r) => r.due <= now);
      if (!row) return undefined;
      row.due = new Date(now.getTime() + 120_000); // the lease
      return row;
    },
    async giveUp(id) {
      gaveUp.push(id);
      rows.splice(
        rows.findIndex((r) => r.id === id),
        1,
      );
    },
  };
  return { store, rows, finished, gaveUp };
}

test("a checking row left by a restart is finished by the sweep", async () => {
  const t0 = new Date("2026-01-01T00:00:00Z");
  const fake = fakeStore([{ id: "a", received_at: t0, due: t0 }]);
  const counts = await sweepStuckChecks({
    store: fake.store,
    finish: async (id) => {
      fake.finished.push(id);
      fake.rows.splice(0, 1);
    },
    now: () => t0,
  });
  assert.deepEqual(fake.finished, ["a"]);
  assert.deepEqual(counts, { finished: 1, gaveUp: 0 });
});

test("a check that throws is retried and given up after the deadline", async () => {
  const t0 = new Date("2026-01-01T00:00:00Z");
  const fake = fakeStore([{ id: "a", received_at: t0, due: t0 }]);
  let clock = t0;
  let tries = 0;
  const finish = async () => {
    // What finishPendingCheck does on failure: back off, then stay checking.
    fake.rows[0]!.due = new Date(clock.getTime() + retryDelayMs(tries++));
  };
  const sweep = () =>
    sweepStuckChecks({ store: fake.store, finish, now: () => clock });
  await sweep();
  assert.equal(tries, 1);
  await sweep(); // not due yet
  assert.equal(tries, 1);
  clock = new Date(t0.getTime() + HOUR);
  await sweep();
  assert.equal(tries, 2);
  clock = new Date(t0.getTime() + 24 * HOUR);
  fake.rows[0]!.due = clock;
  const counts = await sweep();
  assert.equal(tries, 2, "the check is not run again");
  assert.deepEqual(fake.gaveUp, ["a"]);
  assert.equal(counts.gaveUp, 1);
});

test("two workers never finish the same row twice", async () => {
  const t0 = new Date("2026-01-01T00:00:00Z");
  const fake = fakeStore([{ id: "a", received_at: t0, due: t0 }]);
  const finish = async (id: string) => {
    fake.finished.push(id);
    await new Promise((resolve) => setTimeout(resolve, 10));
  };
  await Promise.all([
    sweepStuckChecks({ store: fake.store, finish, now: () => t0 }),
    sweepStuckChecks({ store: fake.store, finish, now: () => t0 }),
  ]);
  assert.deepEqual(fake.finished, ["a"]);
});
