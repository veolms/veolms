import assert from "node:assert/strict";
import { test } from "node:test";

import { createBatchWriter } from "./batch-writer.ts";

const logger = { warn() {} };
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

await test("entries that arrive together are one write", async () => {
  const writes: number[][] = [];
  const writer = createBatchWriter<number>({
    name: "test",
    logger,
    write: async (entries) => void writes.push(entries),
  });
  await Promise.all([writer.save(1), writer.save(2), writer.save(3)]);
  assert.deepEqual(writes, [[1, 2, 3]]);
  await writer.stop();
});

await test("what arrives while a batch is being saved goes into the next", async () => {
  const writes: number[][] = [];
  const writer = createBatchWriter<number>({
    name: "test",
    logger,
    saveDelayMs: 1,
    write: async (entries) => {
      writes.push(entries);
      await sleep(30);
    },
  });
  const first = writer.save(1);
  await sleep(10);
  await Promise.all([first, writer.save(2), writer.save(3)]);
  assert.deepEqual(writes, [[1], [2, 3]]);
  await writer.stop();
});

await test("a failed save is told so; a failed add is kept and tried again", async () => {
  const saved: string[] = [];
  let down = true;
  const writer = createBatchWriter<string>({
    name: "test",
    logger,
    addDelayMs: 5,
    saveDelayMs: 1,
    write: async (entries) => {
      if (down) throw new Error("no database");
      saved.push(...entries);
    },
  });
  writer.add("tap");
  await assert.rejects(writer.save("webhook"), /no database/u);
  assert.deepEqual(saved, []);
  down = false;
  await sleep(60);
  assert.deepEqual(saved, ["tap"]);
  await writer.stop();
});

await test("one entry the database refuses does not lose the others", async () => {
  const saved: number[] = [];
  const writer = createBatchWriter<number>({
    name: "test",
    logger,
    write: async (entries) => {
      if (entries.includes(3)) {
        throw Object.assign(new Error("bad value"), { code: "22P02" });
      }
      saved.push(...entries);
    },
  });
  const results = await Promise.allSettled([1, 2, 3, 4].map(writer.save));
  assert.deepEqual(
    results.map((result) => result.status),
    ["fulfilled", "fulfilled", "rejected", "fulfilled"],
  );
  assert.deepEqual(saved, [1, 2, 4]);
  await writer.stop();
});

await test("flush and stop save what is waiting", async () => {
  const saved: number[] = [];
  const writer = createBatchWriter<number>({
    name: "test",
    logger,
    addDelayMs: 60_000,
    maxBatch: 2,
    write: async (entries) => void saved.push(...entries),
  });
  writer.add(1);
  await writer.flush();
  assert.deepEqual(saved, [1]);
  for (const entry of [2, 3, 4]) writer.add(entry);
  await writer.stop();
  assert.deepEqual(saved, [1, 2, 3, 4]);
});
