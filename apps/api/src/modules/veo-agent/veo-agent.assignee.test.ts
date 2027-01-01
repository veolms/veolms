import assert from "node:assert/strict";
import test from "node:test";

import { assigneeAnswered, assigneeIn } from "./veo-agent.assignee.ts";

const person = (id: string, name: string, username: string | null = null) => ({
  id,
  name,
  username,
});
const team = [
  person("mark", "Mark Dsouza", "mark"),
  person("a1", "Anurag Singh", "anurag"),
  person("a2", "Anurag Mehta", "anuragm"),
  person("priya", "Priyanka Rao"),
  person("rahul", "Rahul Verma", "rahul"),
  person("me", "Bhupesh Kumar"),
];
const read = (text: string, report = false) =>
  assigneeIn(text, team, "me", { report });
const summary = (text: string) => {
  const found = read(text);
  if (found.kind === "one") return found.person.id;
  if (found.kind === "ask") {
    return `${found.why}: ${found.people.map(({ id }) => id).join(",")}`;
  }
  return found.kind;
};

void test("ordinary words are nobody, however close to a name", () => {
  for (const text of [
    "Add a dark mode to the player",
    "Task for dark mode in the player",
    "mark the lesson as done when it ends",
    "Mark the lesson as done when it ends",
    "please mark all as read",
    "The dark theme should be the default",
    "Fix the certificate page",
    "tell me why the build fails",
    "create a task for later",
  ]) {
    assert.equal(summary(text), "none", text);
  }
});

void test("a name counts where the work is handed over", () => {
  const cases: Array<[string, string]> = [
    ["Task for Mark: add a dark mode", "mark"],
    ["ask mark to fix the login page", "mark"],
    ["Mark should fix the login page", "mark"],
    ["Hey Rahul, please fix the login page", "rahul"],
    ["Assign it to Priyanka Rao", "priya"],
    ["fix the footer @anuragm", "a2"],
    ["Rahul ko bolo invoice check kare", "rahul"],
    ["Tasks for Rahul:\nfix the footer", "rahul"],
  ];
  for (const [text, id] of cases) assert.equal(summary(text), id, text);
});

void test("unclear people are asked about, never picked", () => {
  const cases: Array<[string, string]> = [
    ["Task for Anurag: fix login", "shared: a1,a2"],
    ["assign to Priyanka Roa", "close: priya"],
    ["give it to rahull", "close: rahul"],
    ["Rahul should ask Priyanka Rao for the logo", "several: rahul,priya"],
    ["Assign to Rahul and Priyanka Rao", "several: rahul,priya"],
    ["fix the login page with Rahul", "maybe: rahul"],
    ["remind me to ask Rahul about the logo", "several: rahul"],
  ];
  for (const [text, expected] of cases)
    assert.equal(summary(text), expected, text);
  assert.deepEqual(read("Assign this to Zorbo: renew the domain"), {
    kind: "unknown",
    name: "Zorbo",
  });
});

void test("themselves, or nobody yet", () => {
  for (const text of [
    "Task for me: call the printer",
    "remind me to renew the domain",
    "I'll fix the footer",
    "assign to Bhupesh Kumar",
  ]) {
    assert.equal(summary(text), "self", text);
  }
  assert.equal(summary("fix the footer, leave it unassigned"), "nobody");
});

void test("a name in a report of what is wrong is not who fixes it", () => {
  assert.equal(
    read("The player is black for Rahul Verma since the update", true).kind,
    "none",
  );
});

void test("an answer to who it is for", () => {
  const answered = (text: string) => {
    const found = assigneeAnswered(text, team, "me");
    return found.kind === "one" ? found.person.id : found.kind;
  };
  assert.equal(answered("rahul"), "rahul");
  assert.equal(answered("Rahul please"), "rahul");
  assert.equal(answered("me"), "self");
  assert.equal(answered("nobody yet"), "nobody");
  assert.equal(answered("anurag"), "ask");
  assert.equal(answered("rahull"), "ask");
  assert.equal(answered("Zorbo"), "unknown");
  assert.equal(answered("whoever has time for this today"), "none");
});

void test("a username is that person, whatever else is in it", () => {
  const people = [
    person("rai", "Priya Rai", "priya"),
    person("john", "John Smith", "priya_dev"),
    person("dot", "Asha Nair", "asha.n"),
  ];
  const who = (text: string) => {
    const found = assigneeIn(text, people, "me");
    return found.kind === "one" ? found.person.id : found.kind;
  };
  assert.equal(who("Task for @priya_dev: publish results"), "john");
  assert.equal(who("assign to priya_dev"), "john");
  assert.equal(who("Task for @asha.n: publish results"), "dot");
  assert.equal(who("Assign this to @asha.n."), "dot");
  assert.equal(who("Task for @priya: publish results"), "rai");
  assert.deepEqual(assigneeIn("assign to @priya_ops", people, "me"), {
    kind: "unknown",
    name: "@priya_ops",
  });
});

void test("not them, them or me, and a name that only has the trouble", () => {
  assert.equal(summary("Don't assign this to Rahul"), "maybe: ");
  assert.equal(summary("Rahul ko assign mat karo"), "maybe: ");
  assert.equal(summary("Assign to Rahul or me"), "several: rahul");
  assert.equal(summary("Assign to me or Rahul"), "several: rahul");
  assert.equal(
    read("Rahul ko player mein black screen dikh rahi hai", true).kind,
    "none",
  );
  assert.equal(
    summary("Rahul ko player mein black screen dikh rahi hai"),
    "none",
  );
  assert.equal(
    summary("Player crash karta hai, Rahul ko assign karo"),
    "rahul",
  );
  assert.equal(summary("Rahul ko login theek karna hai"), "rahul");
  assert.equal(summary("Task for Rahul, not Mark: fix login"), "rahul");
});

void test("part of a longer username, or of an e-mail address, is nobody", () => {
  for (const text of [
    "Assign to @rahul.ops",
    "Task: email sales@rahul.com the new logo",
    "Task: email rahul@example.com the new logo",
  ]) {
    assert.notEqual(summary(text), "rahul", text);
  }
  assert.equal(summary("Assign to @rahul. Fix the login"), "rahul");
  assert.equal(summary("Assign to @rahul's list"), "rahul");
});
