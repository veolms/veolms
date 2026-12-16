import assert from "node:assert/strict";
import { test } from "node:test";

import { sumAssigneeReminders, taskReminderDay } from "./tasks.reminder.ts";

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

void test("an assignee is told once, with their tasks added up over allowed chats", () => {
  const totals = sumAssigneeReminders(
    [
      { user_id: "a", room_id: "r1", count: 2, overdue: 1 },
      { user_id: "a", room_id: "r2", count: 1, overdue: 0 },
      { user_id: "a", room_id: "learners", count: 5, overdue: 5 },
      { user_id: "b", room_id: "learners", count: 1, overdue: 0 },
    ],
    (roomId) => roomId !== "learners",
  );
  assert.deepEqual([...totals], [["a", { count: 3, overdue: 1 }]]);
});
