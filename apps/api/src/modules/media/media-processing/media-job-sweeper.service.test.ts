import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decideExpiredLease,
  handleEachJob,
  NO_WORKER_WARNING_AFTER_MS,
  partitionExpiredJobs,
  shouldWarnNoWorker,
} from "./media-job-sweeper.service.ts";

void test("an expired lease with attempts left goes back to the queue", () => {
  assert.equal(decideExpiredLease({ attempts: 1, max_attempts: 3 }), "requeue");
  assert.equal(decideExpiredLease({ attempts: 2, max_attempts: 3 }), "requeue");
});

void test("an expired lease on the last attempt fails the job", () => {
  assert.equal(decideExpiredLease({ attempts: 3, max_attempts: 3 }), "fail");
  assert.equal(decideExpiredLease({ attempts: 4, max_attempts: 3 }), "fail");
});

void test("expired jobs are split by their attempts", () => {
  const jobs = [
    { id: "a", attempts: 1, max_attempts: 3 },
    { id: "b", attempts: 3, max_attempts: 3 },
    { id: "c", attempts: 0, max_attempts: 1 },
    { id: "d", attempts: 1, max_attempts: 1 },
  ];
  const { requeue, fail } = partitionExpiredJobs(jobs);
  assert.deepEqual(
    requeue.map((job) => job.id),
    ["a", "c"],
  );
  assert.deepEqual(
    fail.map((job) => job.id),
    ["b", "d"],
  );
});

void test("no warning while nothing waits", () => {
  assert.equal(
    shouldWarnNoWorker({ lastSeenAt: null, queued: 0 }, new Date()),
    false,
  );
});

void test("a warning when jobs wait and no worker was seen for 5 minutes", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  assert.equal(shouldWarnNoWorker({ lastSeenAt: null, queued: 2 }, now), true);
  assert.equal(
    shouldWarnNoWorker(
      {
        lastSeenAt: new Date(now.getTime() - NO_WORKER_WARNING_AFTER_MS - 1),
        queued: 1,
      },
      now,
    ),
    true,
  );
  assert.equal(
    shouldWarnNoWorker(
      { lastSeenAt: new Date(now.getTime() - 30_000), queued: 5 },
      now,
    ),
    false,
  );
});

void test("each completed job is handled once, in order", async () => {
  const seen: string[] = [];
  const handled = await handleEachJob(
    [{ id: "a" }, { id: "b" }],
    async (job) => {
      seen.push(job.id);
    },
  );
  assert.equal(handled, 2);
  assert.deepEqual(seen, ["a", "b"]);
});

void test("a failing job is logged and does not stop the others or throw", async () => {
  const warnings: unknown[][] = [];
  const seen: string[] = [];
  const handled = await handleEachJob(
    [{ id: "a" }, { id: "b" }, { id: "c" }],
    async (job) => {
      if (job.id === "b") throw new Error("boom");
      seen.push(job.id);
    },
    { warn: (...args: unknown[]) => void warnings.push(args) } as never,
  );
  assert.equal(handled, 2);
  assert.deepEqual(seen, ["a", "c"]);
  assert.equal(warnings.length, 1);
});
