/** The measuring itself, with no AI: node --test <this file> */
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import type { AiDecisionAnswer } from "../../../src/modules/ai/providers/provider.ts";
import { decideOne, loadVeo, type AskJev } from "./decide.ts";
import { readMessages, type TestMessage } from "./messages.ts";
import { report } from "./score.ts";

const line = (more: object) =>
  JSON.stringify({
    id: "one",
    lang: "en",
    from: "learner",
    text: "The notes button does nothing",
    expect: { outcome: "ticket", category: "bug" },
    ...more,
  });
const message = (more: object = {}): TestMessage =>
  readMessages(line(more))[0]!;
const picks = (choices: Record<string, string>): AskJev => {
  const answers: Record<string, AiDecisionAnswer> = {};
  for (const [id, choice] of Object.entries(choices))
    answers[id] = {
      type: "choice",
      choice,
      probabilities: { [choice]: 0.95 },
    } as AiDecisionAnswer;
  return () =>
    Promise.resolve({
      answers,
      model: "jev",
      usage: {
        inputTokens: 1,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    });
};
const veo = await loadVeo(path.resolve(import.meta.dirname, "../../../../.."));
const SUPPORT = {
  intent: "support",
  complete: "clear",
  meaning: "real",
  support_kind: "problem",
};

test("a wrong line is named by its number, without its words", () => {
  assert.throws(
    () => readMessages(`${line({})}\n{"text":"secret words"`),
    (error: Error) =>
      error.message.includes("Line 2") && !error.message.includes("secret"),
  );
  assert.throws(() => readMessages(`${line({})}\n${line({})}`), /used twice/);
  assert.throws(() => readMessages(line({ expect: {} })), /outcome/);
});

test("a message is decided the way Veo does", async () => {
  const of = async (one: TestMessage, choices: Record<string, string>) =>
    (await decideOne(veo, one, picks(choices))).decided;
  const bug = { ...SUPPORT, problem_category: "bug" };
  assert.deepEqual(await of(message(), bug), {
    outcome: "ticket",
    category: "bug",
    ticket: null,
  });
  // The same words from the team are work for a developer.
  assert.equal((await of(message({ from: "team" }), bug)).outcome, "task");
  assert.equal(
    (await of(message(), { ...bug, complete: "vague" })).outcome,
    "ask",
  );
  assert.equal(
    (await of(message(), { intent: "chat", topic: "certificates" })).outcome,
    "talk",
  );
  const before = { tickets: [{ title: "No sound", category: "video" }] };
  assert.equal((await of(message(before), { ...bug, ticket: "T1" })).ticket, 0);
});

test("Jev never reads personal details, and is not asked about a greeting", async () => {
  let read = "";
  const one = message({ text: "Mail me at asha@example.com, video stops" });
  await decideOne(veo, one, (input, questions) => {
    read = JSON.stringify(input);
    return picks(SUPPORT)(input, questions);
  });
  assert.match(read, /video stops/);
  assert.doesNotMatch(read, /asha@/);
  const hello = await decideOne(veo, message({ text: "Hello" }), () =>
    Promise.reject(new Error("asked")),
  );
  assert.equal(hello.decided.outcome, "talk");
});

test("the shares count what they say", () => {
  const row = (more: object, decided: object, ms: number | null = 100) => ({
    message: message(more),
    decided: { outcome: "ticket", category: "bug", ticket: null, ...decided },
    ms,
  });
  const result = report([
    row({}, {}, 100),
    row({ id: "wrong-kind" }, { category: "video" }, 900),
    row(
      { id: "junk", expect: { outcome: "ask", junk: true } },
      { category: "other" },
      200,
    ),
    row(
      {
        id: "pay",
        lang: "hi",
        expect: { outcome: "ticket", category: "payment", mustReach: true },
      },
      { outcome: "ask", category: null },
    ),
  ] as Parameters<typeof report>[0]);
  assert.deepEqual(result.outcome, { right: 2, of: 4 });
  assert.deepEqual(result.category, { right: 1, of: 2 });
  assert.deepEqual(result.reach, { right: 0, of: 1 });
  assert.deepEqual(result.junk, { right: 1, of: 3 });
  assert.deepEqual(result.byLanguage["hi"], { right: 0, of: 1 });
  assert.deepEqual(result.ms, { p50: 100, p95: 900 });
  assert.deepEqual(
    result.wrong.map((one) => one.id),
    ["wrong-kind", "junk", "pay"],
  );
});
