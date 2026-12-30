import assert from "node:assert/strict";
import { test } from "node:test";

import { findMentions } from "@veolms/contracts/username-rules";
import { extractPlainText } from "./discussion.utils.ts";

/** The usernames each "@name" of a post may be, the likeliest first. */
const mentioned = (content: string) =>
  findMentions(extractPlainText(content)).map((mention) => mention.candidates);

await test("underscores inside a word are kept, in names and in text", () => {
  assert.equal(
    extractPlainText("Hi @john_doe_99, see my_file_name.js"),
    "Hi @john_doe_99, see my_file_name.js",
  );
  assert.equal(
    extractPlainText("@john_doe please open my_file"),
    "@john_doe please open my_file",
  );
  assert.equal(
    extractPlainText("@_john_ and __dirname"),
    "@_john_ and __dirname",
  );
  assert.equal(extractPlainText("नमस्ते_जी_आप"), "नमस्ते_जी_आप");
});

await test("emphasis still loses its marks", () => {
  assert.equal(
    extractPlainText(
      "_one_ __two__ *three* **four** ***five*** (_six_), _a_b_",
    ),
    "one two three four five (six), a_b",
  );
  assert.equal(extractPlainText("_@john_doe_ **@ada_l**"), "@john_doe @ada_l");
});

await test("a long line of unclosed underscores is read quickly", () => {
  const started = performance.now();
  extractPlainText(" _a".repeat(6_600));
  assert.ok(performance.now() - started < 1_000);
});

await test("a mention may be a name with dots and hyphens, or end before one", () => {
  assert.deepEqual(mentioned("Hi @john_doe_99!"), [["john_doe_99"]]);
  assert.deepEqual(mentioned("Ask @John.Doe-1"), [
    ["john.doe-1", "john.doe-", "john.doe", "john.", "john"],
  ]);
  assert.deepEqual(mentioned("Thanks @john."), [["john.", "john"]]);
  assert.deepEqual(mentioned("@john...@mary"), [
    ["john...", "john..", "john.", "john"],
    ["mary"],
  ]);
});

await test("an email address, a short word and an overlong one are no mention", () => {
  assert.deepEqual(mentioned("me@example.com @ab @"), []);
  assert.deepEqual(mentioned(`@${"a".repeat(31)}`), []);
  assert.deepEqual(mentioned(`@${"a".repeat(30)}`), [["a".repeat(30)]]);
});
