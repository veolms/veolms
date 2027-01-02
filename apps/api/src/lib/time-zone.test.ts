import assert from "node:assert/strict";
import { test } from "node:test";

import { localInstant } from "./time-zone.ts";

const at = (...args: Parameters<typeof localInstant>) =>
  localInstant(...args).toISOString();

void test("midnight in India, and a month or day counted on past its end", () => {
  assert.equal(at(2027, 1, 1, 0, "Asia/Kolkata"), "2026-12-31T18:30:00.000Z");
  assert.equal(at(2027, 0, 1, 0, "Asia/Kolkata"), "2026-11-30T18:30:00.000Z");
  assert.equal(at(2026, 12, 32, 0, "Asia/Kolkata"), "2026-12-31T18:30:00.000Z");
});

void test("a day whose midnight the clocks skip starts at its first moment", () => {
  // Santiago goes from 23:59 on the 5th to 01:00 on the 6th, at 04:00 UTC.
  assert.equal(
    at(2026, 9, 6, 0, "America/Santiago"),
    "2026-09-06T04:00:00.000Z",
  );
  // The days on either side are ordinary.
  assert.equal(
    at(2026, 9, 5, 0, "America/Santiago"),
    "2026-09-05T04:00:00.000Z",
  );
  assert.equal(
    at(2026, 9, 7, 0, "America/Santiago"),
    "2026-09-07T03:00:00.000Z",
  );
});

void test("an hour on the other side of a clock change keeps its local time", () => {
  assert.equal(
    at(2026, 3, 8, 8, "America/New_York"),
    "2026-03-08T12:00:00.000Z",
  );
  assert.equal(
    at(2026, 11, 1, 8, "America/New_York"),
    "2026-11-01T13:00:00.000Z",
  );
});
