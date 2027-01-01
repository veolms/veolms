import assert from "node:assert/strict";
import test from "node:test";

import { searchNames, type DirectoryPerson } from "./veo-agent.people.ts";

const person = (id: string, name: string, username: string | null = null) =>
  ({ id, name, username }) satisfies DirectoryPerson;

const directory = [
  person("1", "Anurag Singh", "anurag"),
  person("2", "Anurag Mehta", "anuragm"),
  person("3", "Priyanka Rao"),
  person("4", "Rahul Verma"),
  person("me", "Bhupesh Kumar"),
];

void test("no name means nobody is named", () => {
  assert.equal(searchNames("fix the video page", directory, "me").kind, "none");
});

void test("a whole name or a username is exact and unique", () => {
  const found = searchNames("ask Anurag Mehta to call", directory, "me");
  assert.equal(found.kind, "one");
  assert.equal(found.kind === "one" && found.person.id, "2");
  const byUsername = searchNames("tell @anuragm now", directory, "me");
  assert.equal(byUsername.kind === "one" && byUsername.person.id, "2");
});

void test("a first name two people share is ambiguous, never guessed", () => {
  const found = searchNames("Task for Anurag: fix login", directory, "me");
  assert.equal(found.kind, "ambiguous");
  assert.deepEqual(
    found.kind === "ambiguous" && found.mention.people.map((p) => p.id),
    ["1", "2"],
  );
});

void test("a typo still finds one person, and says it was a typo", () => {
  const found = searchNames("assign to Priyanka Roa", directory, "me");
  assert.equal(found.kind, "one");
  assert.equal(found.kind === "one" && found.mention.fuzzy, true);
  const first = searchNames("give it to Rahull", directory, "me");
  assert.equal(first.kind === "one" && first.person.id, "4");
});

void test("a name nobody has is unknown, not a near match", () => {
  const found = searchNames("assign this to Zorbo please", directory, "me");
  assert.deepEqual(found, { kind: "unknown", name: "Zorbo" });
  assert.equal(
    searchNames("fix the login for Safari users", directory, "me").kind,
    "none",
  );
  assert.equal(searchNames("task for later", directory, "me").kind, "none");
  // Short or common words are never taken for names.
  assert.equal(searchNames("tell me to rest", directory, "me").kind, "none");
});

void test("naming yourself is no one else; two different names are several", () => {
  assert.equal(
    searchNames("Bhupesh should fix it", directory, "me").kind,
    "none",
  );
  const two = searchNames("Rahul should ask Priyanka", directory, "me");
  assert.equal(two.kind, "several");
});
