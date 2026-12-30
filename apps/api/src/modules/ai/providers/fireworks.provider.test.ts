import assert from "node:assert/strict";
import { test } from "node:test";
import { createFireworksProvider } from "./fireworks.provider.ts";
import { AiProviderError } from "./provider.ts";

const credentials = {
  apiKey: "fw-test-key-00000000000001234",
  workspaceId: null,
};
const request = {
  model: "accounts/fireworks/models/deepseek-v4p1-flash-1214",
  system: "Write a title.",
  user: "The video stops",
  schema: {
    type: "object",
    properties: { title: { type: "string" }, summary: { type: "string" } },
    required: ["title"],
  },
  maxTokens: 300,
  effort: null,
};

/** Fireworks streams its answer as server-sent events. */
function fakeFetch(status: number, chunks: object[] | object) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = ((url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const body = Array.isArray(chunks)
      ? [...chunks.map((chunk) => JSON.stringify(chunk)), "[DONE]"]
          .map((line) => `data: ${line}\n\n`)
          .join("")
      : JSON.stringify(chunks);
    return Promise.resolve(
      new Response(body, {
        status,
        headers: {
          "Content-Type": Array.isArray(chunks)
            ? "text/event-stream"
            : "application/json",
        },
      }),
    );
  }) as typeof fetch;
  return { impl, calls };
}
const said = (content: string, finish_reason: string | null = null) => ({
  id: "1",
  object: "chat.completion.chunk",
  model: request.model,
  choices: [{ index: 0, delta: { content }, finish_reason }],
});
const usage = {
  id: "1",
  object: "chat.completion.chunk",
  model: request.model,
  choices: [],
  usage: {
    prompt_tokens: 120,
    completion_tokens: 9,
    total_tokens: 129,
    prompt_tokens_details: { cached_tokens: 100 },
  },
};

await test("Fireworks: the schema is enforced and shown, usage is counted", async () => {
  const { impl, calls } = fakeFetch(200, [
    said('{"title":"Video stops",'),
    said('"summary":null}', "stop"),
    usage,
  ]);
  const result = await createFireworksProvider(credentials, impl).generateJson(
    request,
  );
  assert.deepEqual(JSON.parse(result.text), { title: "Video stops" });
  assert.equal(result.ending, "complete");
  assert.deepEqual(result.usage, {
    inputTokens: 20,
    outputTokens: 9,
    cacheReadTokens: 100,
    cacheWriteTokens: 0,
  });
  assert.equal(
    calls[0]!.url,
    "https://api.fireworks.ai/inference/v1/chat/completions",
  );
  const body = JSON.parse(String(calls[0]!.init.body)) as {
    model: string;
    messages: Array<{ role: string; content: string }>;
    response_format: { type: string; json_schema: { schema: object } };
  };
  assert.equal(body.model, request.model);
  assert.equal(body.response_format.type, "json_schema");
  assert.match(body.messages[0]!.content, /JSON Schema/);
  assert.equal(body.messages[1]!.content, request.user);
});

await test("Fireworks: an answer that stops half way is not used as whole", async () => {
  for (const end of ["length", null]) {
    const { impl } = fakeFetch(200, [said('{"title":"Vid', end)]);
    const result = await createFireworksProvider(
      credentials,
      impl,
    ).generateJson(request);
    assert.equal(result.ending, "cut_off");
  }
});

await test("Fireworks: errors are named, and the key is in none of them", async () => {
  for (const [status, code] of [
    [401, "invalid_key"],
    [429, "rate_limited"],
    [503, "overloaded"],
    [400, "bad_request"],
  ] as const) {
    const { impl, calls } = fakeFetch(status, { error: { message: "no" } });
    await assert.rejects(
      createFireworksProvider(credentials, impl).generateJson(request),
      (error: unknown) =>
        error instanceof AiProviderError &&
        error.code === code &&
        !error.message.includes(credentials.apiKey),
    );
    // The caller retries: it knows how long somebody waits.
    assert.equal(calls.length, 1);
  }
});
