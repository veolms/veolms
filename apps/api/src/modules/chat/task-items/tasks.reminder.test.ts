import assert from "node:assert/strict";
import { test } from "node:test";

import { taskReminderDay } from "./tasks.reminder.ts";

void test("the reminder is due from 10:00 India time, for India's date", () => {
  // 09:59 in India (04:29 UTC): not yet.
  assert.equal(taskReminderDay(new Date("2030-01-10T04:29:00Z")), null);
  // 10:00 in India.
  assert.equal(taskReminderDay(new Date("2030-01-10T04:30:00Z")), "2030-01-10");
  // 23:59 in India is still that day, though UTC is 18:29.
  assert.equal(taskReminderDay(new Date("2030-01-10T18:29:00Z")), "2030-01-10");
  // 00:30 the next day in India (19:00 UTC): too early for the new day.
  assert.equal(taskReminderDay(new Date("2030-01-10T19:00:00Z")), null);
});
