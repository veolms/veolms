import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../../lib/errors.ts";
import { ANSWER_LENGTH, cutAnswer, errorText } from "./answer.ts";

/** Reads an answer to its end, as an AI app does with `from`. */
function readAll(text: string): string[] {
  const parts: string[] = [];
  let from: number | undefined = 0;
  while (from !== undefined && parts.length < 20) {
    const answer = cutAnswer(text, from);
    const cut = /\n\[cut: call again with "from": (\d+)\]$/u.exec(answer);
    parts.push(cut ? answer.slice(0, cut.index) : answer);
    from = cut ? Number(cut[1]) : undefined;
  }
  return parts;
}

await test("a long answer comes in parts that join to the whole", () => {
  const text = Array.from({ length: 45_000 }, (_, index) => index % 10).join(
    "",
  );
  const parts = readAll(text);
  assert.equal(parts.length, 3);
  assert.equal(parts.join(""), text);
  assert.ok(parts.every((part) => part.length <= ANSWER_LENGTH));
  assert.equal(cutAnswer("short"), "short");
});

await test("a cut never splits an emoji in two", () => {
  const text = `${"x".repeat(ANSWER_LENGTH - 1)}😀 end`;
  const parts = readAll(text);
  assert.equal(parts.join(""), text);
  assert.ok(parts.every((part) => part.isWellFormed()));
});

await test("asking past the end says so instead of sending nothing", () => {
  assert.equal(cutAnswer("short", 99), "[nothing more]");
});

await test("only our own refusals are passed on in words", () => {
  assert.equal(
    errorText(new AppError(403, "FORBIDDEN", "You cannot do this.")),
    "FORBIDDEN: You cannot do this.",
  );
  assert.equal(
    errorText(
      new AppError(400, "VALIDATION_ERROR", "Not valid.", [
        { path: "courseId", message: "Invalid UUID" },
      ]),
      { type: "object" },
    ),
    'VALIDATION_ERROR: Not valid.\n- courseId: Invalid UUID\nThe input must fit: {"type":"object"}',
  );
  assert.equal(
    errorText(new Error("riya@x.com is a duplicate key")),
    "Something went wrong.",
  );
  assert.equal(
    errorText(new AppError(500, "DB_DOWN", "10.0.0.3 refused")),
    "Something went wrong.",
  );
});

await test("a refused input names its rules, but not a whole book of them", () => {
  const wrong = new AppError(400, "VALIDATION_ERROR", "Not valid.");
  assert.match(errorText(wrong, { type: "object" }), /"type":"object"/u);
  const long = errorText(wrong, { rules: "x".repeat(30_000) });
  assert.ok(long.length < 500);
  assert.match(long, /help/u);
});
