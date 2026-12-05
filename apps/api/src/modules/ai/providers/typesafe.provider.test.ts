import assert from "node:assert/strict";
import { test } from "node:test";
import { AiProviderError } from "./provider.ts";
import { createTypesafeProvider } from "./typesafe.provider.ts";

const credentials = {
  apiKey: "ts-test-key-0000000000001234",
  workspaceId: null,
};
const request = {
  model: "jev-1.14.0",
  state: "<learner_answer>obj.name = 'x'</learner_answer>",
  instructions: "How well does the answer show understanding?",
  criteria: ["Wrong", "Thin", "Half", "Most", "All"],
};

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  return { impl, calls };
}

await test("Jev: one score question goes to /v1/systemone with the key", async () => {
  const { impl, calls } = fakeFetch(200, {
    model: "jev-1.14.0",
    answers: { answer: { type: "score", score: 3.4, confidence: 0.8 } },
    usage: { input_tokens: 500, output_tokens: 9 },
  });
  const result = await createTypesafeProvider(credentials, impl).score!(
    request,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://api.typesafe.ai/v1/systemone");
  const headers = calls[0]!.init.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${credentials.apiKey}`);
  const body = JSON.parse(String(calls[0]!.init.body)) as {
    model: string;
    state: string;
    questions: Record<string, { type: string; criteria: string[] }>;
  };
  assert.equal(body.model, "jev-1.14.0");
  assert.equal(body.state, request.state);
  assert.equal(body.questions.answer!.type, "score");
  assert.deepEqual(body.questions.answer!.criteria, request.criteria);
  assert.equal(result.score, 3.4);
  assert.equal(result.confidence, 0.8);
  assert.equal(result.model, "jev-1.14.0");
  assert.equal(result.usage.inputTokens, 500);
  assert.equal(result.usage.outputTokens, 9);
});

await test("Jev: a refused key and a busy server are told apart", async () => {
  for (const [status, code] of [
    [401, "invalid_key"],
    [429, "rate_limited"],
    [529, "overloaded"],
    [422, "bad_request"],
  ] as const) {
    const { impl } = fakeFetch(status, { detail: "x" });
    await assert.rejects(
      createTypesafeProvider(credentials, impl).score!(request),
      (error: unknown) =>
        error instanceof AiProviderError && error.code === code,
      String(status),
    );
  }
});

await test("Jev: a reply without a usable score is an error, not a zero", async () => {
  for (const answers of [
    {},
    { answer: { score: "3", confidence: 0.9 } },
    { answer: { score: 7, confidence: 0.9 } },
  ]) {
    const { impl } = fakeFetch(200, {
      model: "jev-1.14.0",
      answers,
      usage: {},
    });
    await assert.rejects(
      createTypesafeProvider(credentials, impl).score!(request),
      AiProviderError,
    );
  }
});

await test("Jev writes no text: a JSON request is refused", async () => {
  const { impl, calls } = fakeFetch(200, {});
  await assert.rejects(
    createTypesafeProvider(credentials, impl).generateJson({
      model: "jev-1.14.0",
      system: "",
      user: "",
      schema: {},
      maxTokens: 10,
      effort: null,
    }),
    AiProviderError,
  );
  assert.equal(calls.length, 0);
});
