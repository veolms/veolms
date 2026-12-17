import assert from "node:assert/strict";
import { test } from "node:test";

import { isTaskOverdue } from "./chat.task-dates.ts";

void test("a task is late only after its due day, in India, and while not done", () => {
  // 23:30 in India on the 10th (18:00 UTC).
  const evening = new Date("2030-01-10T18:00:00Z");
  assert.equal(
    isTaskOverdue({ status: "todo", dueOn: "2030-01-10" }, evening),
    false,
  );
  assert.equal(
    isTaskOverdue({ status: "doing", dueOn: "2030-01-09" }, evening),
    true,
  );
  assert.equal(
    isTaskOverdue({ status: "done", dueOn: "2030-01-09" }, evening),
    false,
  );
  assert.equal(isTaskOverdue({ status: "todo", dueOn: null }, evening), false);
  // 00:30 on the 11th in India (19:00 UTC): the 10th is over there.
  const after = new Date("2030-01-10T19:00:00Z");
  assert.equal(
    isTaskOverdue({ status: "todo", dueOn: "2030-01-10" }, after),
    true,
  );
});
