import assert from "node:assert/strict";
import { test } from "node:test";
import { createTypesafeProvider } from "./typesafe.provider.ts";

const credentials = {
  apiKey: "ts-test-key-0000000000001234",
  workspaceId: null,
};
const request = {
  model: "jev-1.14.0",
  input: [
    { kind: "text" as const, text: "Message one" },
    { kind: "text" as const, text: "Message two" },
  ],
  questions: {
    intent: {
      type: "choice" as const,
      instructions: "What do they want?",
      options: { task: "A task", chat: "Small talk" },
    },
    priority: {
      type: "score" as const,
      instructions: "How urgent?",
      levels: ["Low", "High"],
    },
  },
};

function reply(answers: Record<string, unknown>) {
  const calls: RequestInit[] = [];
  const impl = (async (_url: string | URL | Request, init?: RequestInit) => {
    calls.push(init ?? {});
    return Response.json({
      model: "jev-1.14.0",
      answers,
      usage: { input_tokens: 120, output_tokens: 1 },
    });
  }) as typeof fetch;
  return { impl, calls };
}

void test("Jev decide: the words go as one state, the questions as typed questions", async () => {
  const { impl, calls } = reply({
    intent: { type: "choice", choice: "task", confidence: 0.9 },
    priority: { type: "score", score: 1, confidence: 0.8 },
  });
  const result = await createTypesafeProvider(credentials, impl).decide!(
    request,
  );
  const body = JSON.parse(String(calls[0]!.body)) as {
    state: string;
    questions: Record<string, { type: string; criteria: unknown }>;
  };
  assert.equal(body.state, "Message one\n\nMessage two");
  assert.equal(body.questions.intent!.type, "choice");
  assert.deepEqual(
    body.questions.intent!.criteria,
    request.questions.intent.options,
  );
  assert.equal(body.questions.priority!.type, "score");
  assert.deepEqual(body.questions.priority!.criteria, ["Low", "High"]);
  const intent = result.answers.intent;
  assert.ok(intent?.type === "choice");
  assert.equal(intent.choice, "task");
  // Without a spread from Jev, the pick carries its own confidence.
  assert.deepEqual(intent.probabilities, { task: 0.9 });
  assert.equal(result.usage.inputTokens, 120);
});

void test("Jev decide: a spread Jev sends is kept; a made-up pick or a missing answer is left out", async () => {
  const spread = reply({
    intent: {
      type: "choice",
      choice: "chat",
      confidence: 0.7,
      probabilities: { task: 0.2, chat: 0.8 },
    },
    priority: { type: "score" },
  });
  const kept = await createTypesafeProvider(credentials, spread.impl).decide!(
    request,
  );
  const intent = kept.answers.intent;
  assert.ok(intent?.type === "choice");
  assert.deepEqual(intent.probabilities, { task: 0.2, chat: 0.8 });
  assert.equal(kept.answers.priority, undefined);

  const made = reply({
    intent: { type: "choice", choice: "made_up", confidence: 0.99 },
  });
  const dropped = await createTypesafeProvider(credentials, made.impl).decide!(
    request,
  );
  assert.deepEqual(dropped.answers, {});
});
