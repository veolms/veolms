import assert from "node:assert/strict";
import { test } from "node:test";
import { withTimeLimit } from "./time-limit.ts";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

await test("the signal stops after the limit, though the person did not stop", async () => {
  const person = new AbortController();
  const signal = withTimeLimit(person.signal, 20);
  assert.equal(signal.aborted, false);
  await wait(60);
  assert.equal(signal.aborted, true);
  assert.equal(person.signal.aborted, false);
});

await test("the person stopping stops it at once", () => {
  const person = new AbortController();
  const signal = withTimeLimit(person.signal, 60_000);
  person.abort();
  assert.equal(signal.aborted, true);
});

await test("with no signal of the person's, the limit still holds", async () => {
  const signal = withTimeLimit(undefined, 20);
  await wait(60);
  assert.equal(signal.aborted, true);
});
