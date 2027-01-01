import assert from "node:assert/strict";
import test from "node:test";

import {
  findDueDate,
  makeTitle,
  messageRequest,
  splitItems,
  withoutCommand,
  withoutIntro,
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

void test("a one-word opening is not the title when more follows", () => {
  const titleOf = (text: string) => makeTitle(withoutCommand(text));
  assert.equal(
    titleOf("Hello, Veo. The video on lesson 5 keeps freezing."),
    "The video on lesson 5 keeps freezing.",
  );
  assert.equal(titleOf("Help! The site is down."), "The site is down.");
  assert.equal(titleOf("Hello Veo."), "Veo.");
  assert.equal(titleOf("Login fails. It says error."), "Login fails.");
});

void test("only the command and a name leaves no title", () => {
  for (const text of [
    "create this task for bhupesh",
    "please add this as a task for bhupesh",
  ]) {
    assert.equal(makeTitle(withoutSpan(withoutCommand(text), "bhupesh")), "");
  }
});

void test("who to send to, and what to say", () => {
  const cases: Array<[string, string, string]> = [
    [
      "Tell Rahul Sharma that his video is fixed",
      "Rahul Sharma",
      "Your video is fixed",
    ],
    ["message @rahul: your refund is done", "@rahul", "Your refund is done"],
    ["Please let Ann know that class is at 5", "Ann", "Class is at 5"],
    ["send a message to a.b@x.com saying hi", "a.b@x.com", "Hi"],
    ["send Rahul a message: hello", "Rahul", "Hello"],
    ["tell rahul his video is fixed", "rahul", "Your video is fixed"],
    ["message Rahul Sharma", "Rahul Sharma", ""],
  ];
  for (const [text, to, body] of cases) {
    assert.deepEqual(messageRequest(text), { to, body }, text);
  }
  for (const other of [
    "the video will not play",
    "send these to support",
    "let me explain: it is broken",
  ]) {
    assert.equal(messageRequest(other), null, other);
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

void test("a report loses the quick button's opening, never all its words", () => {
  assert.equal(
    withoutIntro("I have a feature idea: add dark mode"),
    "Add dark mode",
  );
  assert.equal(withoutIntro("I have a problem:"), "I have a problem:");
  assert.equal(
    withoutIntro("I have a problem with sound"),
    "I have a problem with sound",
  );
});
