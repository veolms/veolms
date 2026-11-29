import assert from "node:assert/strict";
import { test } from "node:test";
import {
  answerLimitStatus,
  cleanQuizTextAnswer,
  countAnswerCharacters,
  countGraphemes,
  LEGACY_ANSWER_LIMITS,
  quizAnswerLimitsSchema,
} from "@veolms/contracts";

await test("counts what a reader sees as one character", () => {
  assert.equal(countAnswerCharacters("👍🏽"), 1);
  assert.equal(countAnswerCharacters("नमस्ते"), 3);
  assert.equal(countAnswerCharacters("क्षत्रिय"), 3);
  assert.equal(countAnswerCharacters("👨‍👩‍👧‍👦"), 1);
});

await test("counts code points where there is no grapheme segmenter", () => {
  assert.equal(countGraphemes("👍🏽", null), 2);
  assert.equal(countGraphemes("नमस्ते", null), 6);
});

await test("counts the answer as it is stored", () => {
  assert.equal(countAnswerCharacters("  a\n\n\n\n\nb  "), 5); // "a\n\n\nb"
});

await test("cleans a written answer as before", () => {
  // One assertion per rule of the moved JSDoc.
  assert.equal(cleanQuizTextAnswer("a\r\nb\rc\u2028d"), "a\nb\nc\nd");
  assert.equal(cleanQuizTextAnswer("a\u0000b\tc"), "ab\tc");
  assert.equal(cleanQuizTextAnswer("a\uD800b"), "ab");
  assert.equal(cleanQuizTextAnswer("a\u202Eb\u200Bc\uFEFF"), "abc");
  assert.equal(cleanQuizTextAnswer("e\u0301"), "\u00E9");
  assert.equal(cleanQuizTextAnswer("a\n\n\n\n\n\nb"), "a\n\n\nb");
  assert.equal(cleanQuizTextAnswer("  \u200D x \n"), "\u200D x");
});

await test("limit status at the edges", () => {
  const l = { minLength: 60, maxLength: 1000 };
  assert.equal(answerLimitStatus("", l), "blank");
  assert.equal(answerLimitStatus("a".repeat(59), l), "too_short");
  assert.equal(answerLimitStatus("a".repeat(60), l), "ok");
  assert.equal(answerLimitStatus("a".repeat(1000), l), "ok");
  assert.equal(answerLimitStatus("a".repeat(1001), l), "too_long");
  assert.equal(answerLimitStatus("a", LEGACY_ANSWER_LIMITS), "ok");
  assert.equal(answerLimitStatus("  ", LEGACY_ANSWER_LIMITS), "blank");
  assert.equal(
    answerLimitStatus("a".repeat(2001), LEGACY_ANSWER_LIMITS),
    "too_long",
  );
});

await test("answer limits schema takes 0 <= min <= max <= 2000 with max >= 1, whole numbers only", () => {
  for (const ok of [
    { minLength: 0, maxLength: 1 },
    { minLength: 60, maxLength: 1000 },
    { minLength: 0, maxLength: 2000 },
  ]) {
    assert.ok(quizAnswerLimitsSchema.safeParse(ok).success);
  }
  for (const bad of [
    // A maximum of 0 makes a question nobody can answer.
    { minLength: 0, maxLength: 0 },
    { minLength: 61, maxLength: 60 },
    { minLength: 0, maxLength: 2001 },
    { minLength: -1, maxLength: 10 },
    { minLength: 1.5, maxLength: 10 },
    { minLength: 1, maxLength: 10, extra: 1 },
  ]) {
    assert.equal(quizAnswerLimitsSchema.safeParse(bad).success, false);
  }
});
