import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decideExpiredLease,
  handleEachJob,
  isWorkerJobPrefix,
  leftoverJobKeys,
  NO_WORKER_WARNING_AFTER_MS,
  partitionExpiredJobs,
  shouldWarnNoWorker,
  workerAttemptFolderOf,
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

const VIDEO = "11111111-1111-4111-8111-111111111111";
const JOB = "22222222-2222-4222-8222-222222222222";
const JOB_PREFIX = `protected/transcoded/${VIDEO}/j-${JOB}`;

void test("a worker output's attempt folder is read from its versioned master path", () => {
  assert.equal(
    workerAttemptFolderOf(`${JOB_PREFIX}/a2/master.m3u8?v=${JOB}-1`, VIDEO),
    `${JOB_PREFIX}/a2`,
  );
  assert.equal(
    workerAttemptFolderOf(`/${JOB_PREFIX}/a1/master.m3u8`, VIDEO),
    `${JOB_PREFIX}/a1`,
  );
});

void test("an output the worker did not write for this video has no attempt folder", () => {
  // MediaConvert output
  assert.equal(
    workerAttemptFolderOf(`protected/transcoded/${VIDEO}/master.m3u8`, VIDEO),
    null,
  );
  // another video's folder
  assert.equal(
    workerAttemptFolderOf(`${JOB_PREFIX}/a1/master.m3u8`, "other-video"),
    null,
  );
  assert.equal(workerAttemptFolderOf("../../etc/master.m3u8", VIDEO), null);
});

void test("only the worker's own j-<job> folder of the video is cleaned", () => {
  assert.equal(isWorkerJobPrefix(JOB_PREFIX, VIDEO, JOB), true);
  assert.equal(
    isWorkerJobPrefix(`public/transcoded/${VIDEO}/j-${JOB}/`, VIDEO, JOB),
    true,
  );
  assert.equal(
    isWorkerJobPrefix(`protected/transcoded/${VIDEO}`, VIDEO, JOB),
    false,
  );
  assert.equal(
    isWorkerJobPrefix(`protected/media/${VIDEO}`, VIDEO, JOB),
    false,
  );
  assert.equal(isWorkerJobPrefix(JOB_PREFIX, VIDEO, "other-job"), false);
});

void test("a finished job's leftovers are every file outside the folders still played", () => {
  const keys = [
    `${JOB_PREFIX}/a1/segment_00000.m4s`,
    `${JOB_PREFIX}/a1/master.m3u8`,
    `${JOB_PREFIX}/a2/master.m3u8`,
    `${JOB_PREFIX}/a2/720p/segment_00000.m4s`,
    `${JOB_PREFIX}/a10/master.m3u8`,
  ];
  assert.deepEqual(leftoverJobKeys(keys, JOB_PREFIX, [`${JOB_PREFIX}/a1`]), [
    `${JOB_PREFIX}/a2/master.m3u8`,
    `${JOB_PREFIX}/a2/720p/segment_00000.m4s`,
    `${JOB_PREFIX}/a10/master.m3u8`,
  ]);
});

void test("a cancelled or failed job with nothing published leaves nothing behind", () => {
  const keys = [`${JOB_PREFIX}/a1/master.m3u8`, `${JOB_PREFIX}/a3/x.m4s`];
  assert.deepEqual(leftoverJobKeys(keys, `${JOB_PREFIX}/`, []), keys);
});

void test("files outside the job's folder are never leftovers", () => {
  assert.deepEqual(
    leftoverJobKeys(
      [
        `protected/transcoded/${VIDEO}/j-${JOB}x/a1/master.m3u8`,
        `public/thumbnails/${VIDEO}/original.webp`,
      ],
      JOB_PREFIX,
      [],
    ),
    [],
  );
});
