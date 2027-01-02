import assert from "node:assert/strict";
import test from "node:test";

import { emiAmounts, emiDueDates, emiSections } from "./emi.split.ts";

const section = (id: string, seconds: number, lessons = 1) => ({
  id,
  seconds,
  lessons,
});

test("amounts are whole rupees, the remainder on EMI 1, and add up", () => {
  assert.deepEqual(emiAmounts(12000, 3), [4000, 4000, 4000]);
  assert.deepEqual(emiAmounts(10000, 3), [3334, 3333, 3333]);
  assert.deepEqual(emiAmounts(999, 2), [500, 499]);
});

test("sections are cut in order by video length, each EMI with one", () => {
  assert.deepEqual(
    emiSections([section("a", 100), section("b", 10), section("c", 10)], 3),
    [["a"], ["b"], ["c"]],
  );
  assert.deepEqual(
    emiSections(
      ["a", "b", "c", "d", "e", "f"].map((id) => section(id, 60)),
      3,
    ),
    [
      ["a", "b"],
      ["c", "d"],
      ["e", "f"],
    ],
  );
  // The longest section last: the earlier EMIs still get one each.
  assert.deepEqual(
    emiSections([section("a", 1), section("b", 1), section("c", 500)], 2),
    [["a", "b"], ["c"]],
  );
});

test("with no video the lessons are counted", () => {
  assert.deepEqual(
    emiSections(
      [section("a", 0, 8), section("b", 0, 1), section("c", 0, 7)],
      2,
    ),
    [["a"], ["b", "c"]],
  );
});

test("dates are the 1st of later months, by the Indian calendar", () => {
  assert.deepEqual(emiDueDates(new Date("2027-01-02T10:00:00Z"), 3), [
    "2027-01-02",
    "2027-02-01",
    "2027-03-01",
  ]);
  // After the 15th: a month later. 15 January, 20:00 UTC, is the 16th in India.
  assert.deepEqual(emiDueDates(new Date("2027-01-15T20:00:00Z"), 3), [
    "2027-01-16",
    "2027-03-01",
    "2027-04-01",
  ]);
  assert.deepEqual(emiDueDates(new Date("2027-11-20T10:00:00Z"), 2), [
    "2027-11-20",
    "2028-01-01",
  ]);
});
