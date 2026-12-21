import assert from "node:assert/strict";
import test from "node:test";

import {
  findDueDate,
  makeTitle,
  splitItems,
  withoutCommand,
  withoutSpan,
} from "./veo-agent.text.ts";

// 2026-12-19 is a Saturday.
const TODAY = "2026-12-19";

void test("a list of two or more bullets is several items; one is not", () => {
  const many = splitItems(
    "Tasks for Rahul:\n- fix login\n- update docs\n3. check mail",
    5,
  );
  assert.equal(many.preamble, "Tasks for Rahul:");
  assert.deepEqual(many.items, ["fix login", "update docs", "check mail"]);
  const one = splitItems("- just one thing", 5);
  assert.deepEqual(one.items, ["- just one thing"]);
  const capped = splitItems("- a\n- b\n- c\n- d", 2);
  assert.equal(capped.items.length, 2);
  assert.equal(capped.truncated, true);
});

void test("the command words and the name come off the title", () => {
  const text = "Please create a task for Rahul to fix the login page";
  assert.equal(withoutCommand(text), "Rahul to fix the login page");
  assert.equal(
    makeTitle(withoutSpan(withoutCommand(text), "Rahul")),
    "Fix the login page",
  );
  assert.equal(makeTitle("  \n"), "");
  const long = makeTitle("word ".repeat(60));
  assert.ok(long.length <= 91 && long.endsWith("…"));
});

void test("only the command and a name leaves no title", () => {
  for (const text of [
    "create this task for bhupesh",
    "please add this as a task for bhupesh",
  ]) {
    assert.equal(makeTitle(withoutSpan(withoutCommand(text), "bhupesh")), "");
  }
});

void test("due days: words, weekdays, dates", () => {
  assert.equal(findDueDate("do it tomorrow", TODAY), "2026-12-20");
  assert.equal(findDueDate("by Monday please", TODAY), "2026-12-21");
  assert.equal(findDueDate("this saturday", TODAY), "2026-12-19");
  assert.equal(findDueDate("saturday", TODAY), "2026-12-26");
  assert.equal(findDueDate("in 3 days", TODAY), "2026-12-22");
  assert.equal(findDueDate("before 24 Dec", TODAY), "2026-12-24");
  assert.equal(findDueDate("on 5/1", TODAY), "2027-01-05");
  assert.equal(findDueDate("2026-12-31", TODAY), "2026-12-31");
  assert.equal(findDueDate("30 feb", TODAY), null);
  assert.equal(findDueDate("no day here", TODAY), null);
});
