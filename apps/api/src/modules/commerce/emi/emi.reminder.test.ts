import assert from "node:assert/strict";
import test from "node:test";

import { emiReminderDay } from "./emi.reminder.ts";

test("reminds from the 1st and from the 5th, by the day in India", () => {
  const at = (utc: string) => emiReminderDay(new Date(utc));
  assert.equal(at("2027-02-01T04:00:00Z"), "2027-02-01");
  assert.equal(at("2027-02-05T04:00:00Z"), "2027-02-05");
  assert.equal(at("2027-02-07T20:00:00Z"), null);
  assert.equal(at("2027-02-04T10:00:00Z"), null);
  assert.equal(at("2027-02-09T10:00:00Z"), null);
  // 1 February, 02:00 in India: too early.
  assert.equal(at("2027-01-31T20:30:00Z"), null);
});
