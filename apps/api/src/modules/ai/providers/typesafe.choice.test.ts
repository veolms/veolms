import assert from "node:assert/strict";
import { test } from "node:test";
import { createTypesafeProvider } from "./typesafe.provider.ts";

const credentials = {
  apiKey: "ts-test-key-0000000000001234",
  workspaceId: null,
};
const request = {
  model: "jev-1.14.0",
  state: "<learner_answer>obj[key] = value;</learner_answer>",
  instructions: "How well does the answer show understanding?",
  criteria: ["Wrong", "Thin", "Half", "Most", "All"],
  choice: {
    instructions: "What holds it back?",
    options: { complete: "Nothing", unexplained: "No explanation" },
  },
};

function reply(answers: Record<string, unknown>) {
  const calls: RequestInit[] = [];
  const impl = (async (_url: string | URL | Request, init?: RequestInit) => {
    calls.push(init ?? {});
    return Response.json({
      model: "jev-1.14.0",
      answers,
      usage: { input_tokens: 300, output_tokens: 2 },
    });
  }) as typeof fetch;
  return { impl, calls };
}

await test("Jev: the choice question rides in the same call as the score", async () => {
  const { impl, calls } = reply({
    answer: { type: "score", score: 1, confidence: 0.9 },
    choice: { type: "choice", choice: "unexplained", confidence: 0.8 },
  });
  const result = await createTypesafeProvider(credentials, impl).score!(
    request,
  );
  assert.equal(calls.length, 1);
  const body = JSON.parse(String(calls[0]!.body)) as {
    questions: Record<string, { type: string; criteria: unknown }>;
  };
  assert.equal(body.questions.answer!.type, "score");
  assert.equal(body.questions.choice!.type, "choice");
  assert.deepEqual(body.questions.choice!.criteria, request.choice.options);
  assert.equal(result.score, 1);
  assert.equal(result.choice, "unexplained");
});

await test("Jev: a missing or unknown choice is dropped, the score kept", async () => {
  for (const choice of [undefined, { choice: "made_up" }, { choice: 3 }]) {
    const { impl } = reply({
      answer: { type: "score", score: 4, confidence: 0.9 },
      ...(choice ? { choice } : {}),
    });
    const result = await createTypesafeProvider(credentials, impl).score!(
      request,
    );
    assert.equal(result.score, 4);
    assert.equal(result.choice, null);
  }
});

await test("Jev: no choice asked, no choice question sent", async () => {
  const { impl, calls } = reply({
    answer: { type: "score", score: 2, confidence: 0.9 },
  });
  const { choice: _unused, ...plain } = request;
  const result = await createTypesafeProvider(credentials, impl).score!(plain);
  const body = JSON.parse(String(calls[0]!.body)) as {
    questions: Record<string, unknown>;
  };
  assert.deepEqual(Object.keys(body.questions), ["answer"]);
  assert.equal(result.choice, null);
});
