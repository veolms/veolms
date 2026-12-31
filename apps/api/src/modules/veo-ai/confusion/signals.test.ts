import assert from "node:assert/strict";
import { test } from "node:test";
import type { LiveQuizQuestion } from "../context/lesson-quiz.repository.ts";
import type { LessonComment } from "./confusion.repository.ts";
import {
  enoughSignal,
  isStale,
  parseSummary,
  shapeSignals,
  signalsHash,
  signalsText,
  type SignalInput,
} from "./signals.ts";

const comment = (over: Partial<LessonComment> = {}): LessonComment => ({
  id: "t",
  kind: "comment",
  title: null,
  text: "text",
  likes: 0,
  userId: "u",
  createdAt: new Date(0),
  replies: [],
  ...over,
});
const q = (
  prompt: string,
  answered: number,
  wrong: number,
): LiveQuizQuestion => ({
  id: prompt,
  prompt,
  answered,
  wrong,
  topWrongOption: null,
});
const c = (
  over: Partial<SignalInput["comments"][number]> = {},
): SignalInput["comments"][number] => ({
  kind: "comment",
  title: null,
  text: "t",
  replies: [],
  ...over,
});
const kept = (
  over: Partial<SignalInput["questions"][number]> = {},
): SignalInput["questions"][number] => ({
  prompt: "p",
  answered: 10,
  wrongShare: 0.5,
  topWrongOption: null,
  ...over,
});

await test("shapeSignals scrubs, clips and stops at the total limit", () => {
  const long = "x".repeat(2_000);
  const comments = Array.from({ length: 50 }, (_, n) =>
    comment({ text: `Riya asks ${long}`, id: String(n) }),
  );
  const input = shapeSignals(comments, [], ["Riya"]);
  assert.ok(
    input.comments.every(
      (item) => item.text.length <= 600 && !item.text.includes("Riya"),
    ),
  );
  assert.ok(
    input.comments.reduce((sum, item) => sum + item.text.length, 0) <=
      12_000 + 600,
  );
  assert.ok(input.comments.length < 50);
  assert.ok(input.comments.length >= 20);
});

await test("a thread with hundreds of replies stays inside the total limit", () => {
  const replies = Array.from({ length: 300 }, (_, n) => ({
    id: String(n),
    text: `Riya says ${"y".repeat(590)}`,
    userId: "u",
  }));
  const input = shapeSignals(
    [comment({ title: "Riya's doubt", replies })],
    [],
    ["Riya"],
  );
  const sent = input.comments[0]!;
  assert.equal(sent.title, "[name]'s doubt");
  assert.ok(sent.replies.every((reply) => !reply.includes("Riya")));
  assert.ok(sent.replies.join("").length <= 12_000 + 600);
  assert.ok(sent.replies.length < 300);
});

await test("only questions with 5 answers or more, worst first, at most 10", () => {
  const input = shapeSignals(
    [],
    [q("a", 4, 4), q("b", 10, 2), q("c", 10, 9)],
    [],
  );
  assert.deepEqual(
    input.questions.map((item) => item.prompt),
    ["c", "b"],
  );
  assert.equal(input.questions[0]!.wrongShare, 0.9);

  const many = Array.from({ length: 15 }, (_, n) => q(`q${n}`, 20, n));
  assert.equal(shapeSignals([], many, []).questions.length, 10);
});

await test("enoughSignal: 3 comments, or any kept question", () => {
  assert.equal(enoughSignal({ comments: [c(), c()], questions: [] }), false);
  assert.equal(
    enoughSignal({ comments: [c(), c(), c()], questions: [] }),
    true,
  );
  assert.equal(enoughSignal({ comments: [], questions: [kept()] }), true);
});

await test("isStale: no row, 14 days, 5 new comments", () => {
  const now = new Date("2026-12-20T00:00:00Z");
  assert.equal(isStale(undefined, now, 0), true);
  assert.equal(
    isStale(
      { built_at: new Date("2026-12-05T00:00:00Z"), comment_count: 3 },
      now,
      3,
    ),
    true,
  );
  assert.equal(
    isStale(
      { built_at: new Date("2026-12-19T00:00:00Z"), comment_count: 3 },
      now,
      7,
    ),
    false,
  );
  assert.equal(
    isStale(
      { built_at: new Date("2026-12-19T00:00:00Z"), comment_count: 3 },
      now,
      8,
    ),
    true,
  );
});

await test("isStale: a comment it was made from was hidden or deleted since", () => {
  const now = new Date("2026-12-20T00:00:00Z");
  const row = { built_at: new Date("2026-12-19T00:00:00Z"), comment_count: 6 };
  assert.equal(isStale(row, now, 6), false);
  assert.equal(isStale(row, now, 5), true);
});

await test("isStale: a summary made without comments, once there are enough", () => {
  const now = new Date("2026-12-20T00:00:00Z");
  const row = { built_at: new Date("2026-12-19T00:00:00Z"), comment_count: 0 };
  assert.equal(isStale(row, now, 2), false);
  assert.equal(isStale(row, now, 3), true);
});

await test("parseSummary never throws, caps at 6, scrubs, maps the wrong share", () => {
  const input = {
    comments: [c(), c(), c()],
    questions: [kept({ wrongShare: 0.62 })],
  };
  // An answer that cannot be read is not "nothing confuses them".
  assert.equal(parseSummary("not json", input, []), null);
  assert.equal(parseSummary('{"concepts":"no"}', input, []), null);
  assert.equal(parseSummary("null", input, []), null);
  assert.deepEqual(parseSummary('{"concepts":[]}', input, []), []);
  assert.deepEqual(
    parseSummary(
      '{"concepts":[null,7,{"concept":"","confuses":"x"}]}',
      input,
      [],
    ),
    [],
  );
  const many = JSON.stringify({
    concepts: Array.from({ length: 20 }, (_, n) => ({
      concept: `C${n}`,
      confuses: "Riya mixes it up",
      comments: 99,
      question: n === 0 ? 1 : 0,
    })),
  });
  const out = parseSummary(many, input, ["Riya"])!;
  assert.equal(out.length, 6);
  assert.equal(out[0]!.wrongShare, 0.62);
  assert.equal(out[1]!.wrongShare, null);
  assert.equal(out[0]!.comments, 3);
  assert.ok(!out[0]!.confuses.includes("Riya"));
});

await test("parseSummary: the points together never count more comments than there are", () => {
  const out = parseSummary(
    JSON.stringify({
      concepts: [1, 2, 2, 1].map((comments, n) => ({
        concept: `C${n}`,
        confuses: "They mix it up",
        comments,
        question: 0,
      })),
    }),
    { comments: [c(), c(), c(), c(), c()], questions: [] },
    [],
  )!;
  assert.deepEqual(
    out.map((concept) => concept.comments),
    [1, 2, 2, 0],
  );
});

await test("parseSummary cuts long texts", () => {
  const out = parseSummary(
    JSON.stringify({
      concepts: [
        {
          concept: "c".repeat(500),
          confuses: "d".repeat(500),
          comments: -4,
          question: 9,
        },
      ],
    }),
    { comments: [c()], questions: [] },
    [],
  )!;
  assert.equal(out[0]!.concept.length, 80);
  assert.equal(out[0]!.confuses.length, 240);
  assert.equal(out[0]!.comments, 0);
  assert.equal(out[0]!.wrongShare, null);
});

await test("signalsHash is the same for the same input and differs for another", () => {
  const one = { comments: [c({ text: "a" }), c(), c()], questions: [] };
  const same = { comments: [c({ text: "a" }), c(), c()], questions: [] };
  const other = { comments: [c({ text: "b" }), c(), c()], questions: [] };
  assert.equal(signalsHash(one), signalsHash(same));
  assert.notEqual(signalsHash(one), signalsHash(other));
  assert.match(signalsHash(one), /^[0-9a-f]{64}$/);
});

await test("signalsText numbers the comments and the quiz questions", () => {
  const text = signalsText({
    comments: [
      c({
        kind: "question",
        title: "Timers",
        text: "Why late?",
        replies: ["Because of the loop"],
      }),
      c({ text: "Nice" }),
    ],
    questions: [
      kept({
        prompt: "What runs first?",
        answered: 40,
        wrongShare: 0.62,
        topWrongOption: "Timers",
      }),
      kept({ prompt: "Other?", answered: 5, wrongShare: 0.2 }),
    ],
  });
  assert.equal(
    text,
    [
      "Comments under the lecture:",
      "Comment 1 (question): Timers / Why late?",
      "- reply: Because of the loop",
      "Comment 2 (comment): Nice",
      "",
      "Quiz results of the lecture:",
      "Quiz question 1: What runs first? - 62% wrong of 40 answers; most picked wrong option: Timers",
      "Quiz question 2: Other? - 20% wrong of 5 answers",
    ].join("\n"),
  );
});

await test("signalsText leaves out a part that has nothing", () => {
  assert.equal(
    signalsText({ comments: [c({ text: "Only this" })], questions: [] }),
    "Comments under the lecture:\nComment 1 (comment): Only this",
  );
});
