import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { DEPLOY_TOOLS, toolJsonSchema } from "../tools.ts";
import { createModel, providerFromKey, type ProviderName } from "./model.ts";

/**
 * Each adapter against canned provider replies (no network, no cost): a
 * first turn that calls a tool, then a final answer. Checks the requests.
 */

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function fakeFetch(replies: Array<() => Response>) {
  const bodies: Array<Record<string, unknown>> = [];
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(input instanceof Request ? input.url : input));
    bodies.push(JSON.parse(String(init?.body ?? "{}")));
    const reply = replies.shift();
    if (!reply) throw new Error("No more canned replies");
    return reply();
  }) as typeof fetch;
  return { bodies, urls };
}

const json = (body: unknown) => () =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const sse = (events: Array<[string, unknown]>) => () =>
  new Response(
    events
      .map(
        ([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
      )
      .join(""),
    {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    },
  );

function claudeStream(content: "tool" | "text") {
  const start: [string, unknown] = [
    "message_start",
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-opus-5-5",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 0 },
      },
    },
  ];
  const blocks: Array<[string, unknown]> =
    content === "tool"
      ? [
          [
            "content_block_start",
            {
              type: "content_block_start",
              index: 0,
              content_block: { type: "text", text: "" },
            },
          ],
          [
            "content_block_delta",
            {
              type: "content_block_delta",
              index: 0,
              delta: { type: "text_delta", text: "Connecting now." },
            },
          ],
          ["content_block_stop", { type: "content_block_stop", index: 0 }],
          [
            "content_block_start",
            {
              type: "content_block_start",
              index: 1,
              content_block: {
                type: "tool_use",
                id: "toolu_1",
                name: "connect_server",
                input: {},
              },
            },
          ],
          [
            "content_block_delta",
            {
              type: "content_block_delta",
              index: 1,
              delta: {
                type: "input_json_delta",
                partial_json: '{"host":"203.0.113.9"}',
              },
            },
          ],
          ["content_block_stop", { type: "content_block_stop", index: 1 }],
        ]
      : [
          [
            "content_block_start",
            {
              type: "content_block_start",
              index: 0,
              content_block: { type: "text", text: "" },
            },
          ],
          [
            "content_block_delta",
            {
              type: "content_block_delta",
              index: 0,
              delta: { type: "text_delta", text: "Done." },
            },
          ],
          ["content_block_stop", { type: "content_block_stop", index: 0 }],
        ];
  return sse([
    start,
    ...blocks,
    [
      "message_delta",
      {
        type: "message_delta",
        delta: {
          stop_reason: content === "tool" ? "tool_use" : "end_turn",
          stop_sequence: null,
        },
        usage: { output_tokens: 5 },
      },
    ],
    ["message_stop", { type: "message_stop" }],
  ]);
}

const tools = DEPLOY_TOOLS.map((tool) => ({
  name: tool.name,
  description: tool.description,
  inputSchema: toolJsonSchema(tool),
}));

async function twoTurns(provider: ProviderName, apiKey: string) {
  const model = await createModel({
    provider,
    apiKey,
    system: "SYSTEM",
    tools,
  });
  const first = await model.send({ text: "Set it up." });
  assert.equal(first.ending, "tools");
  assert.equal(first.calls[0]?.name, "connect_server");
  assert.deepEqual(first.calls[0]?.input, { host: "203.0.113.9" });
  const second = await model.send({
    outcomes: [{ call: first.calls[0]!, output: "Connected.", isError: false }],
  });
  assert.equal(second.ending, "done");
  assert.equal(second.text, "Done.");
  return first;
}

test("keys tell the provider", () => {
  assert.equal(providerFromKey("sk-ant-api03-x"), "claude");
  assert.equal(providerFromKey("sk-proj-x"), "openai");
  assert.equal(providerFromKey("AIzaSyx"), "gemini");
  assert.equal(providerFromKey("xai-x"), "grok");
  assert.equal(providerFromKey("hello"), null);
});

test("Claude: streams, sends tool results back as tool_result", async () => {
  const { bodies } = fakeFetch([claudeStream("tool"), claudeStream("text")]);
  const first = await twoTurns("claude", "sk-ant-test");
  assert.equal(first.text, "Connecting now.");
  const [one, two] = bodies as [Record<string, any>, Record<string, any>];
  assert.equal(one.model, "claude-opus-5-5");
  assert.deepEqual(one.thinking, { type: "adaptive" });
  assert.equal(one.fallbacks, "default");
  assert.equal(one.tools.length, DEPLOY_TOOLS.length);
  assert.equal(one.tools[0].eager_input_streaming, true);
  // Second request: user, assistant (unchanged), user with the result.
  assert.equal(two.messages.length, 3);
  assert.equal(two.messages[1].content[1].type, "tool_use");
  assert.deepEqual(two.messages[2].content[0], {
    type: "tool_result",
    tool_use_id: "toolu_1",
    content: "Connected.",
    is_error: false,
  });
});

function openAiReply(kind: "tool" | "text") {
  return json({
    id: "resp_1",
    object: "response",
    status: "completed",
    model: "gpt-6.2-sol",
    output:
      kind === "tool"
        ? [
            {
              type: "reasoning",
              id: "rs_1",
              summary: [],
              encrypted_content: "ENC",
            },
            {
              type: "function_call",
              id: "fc_1",
              call_id: "call_1",
              name: "connect_server",
              arguments: '{"host":"203.0.113.9"}',
              status: "completed",
            },
          ]
        : [
            {
              type: "message",
              id: "m_1",
              role: "assistant",
              status: "completed",
              content: [
                { type: "output_text", text: "Done.", annotations: [] },
              ],
            },
          ],
  });
}

for (const provider of ["openai", "grok"] as const) {
  test(`${provider}: Responses API, keeps reasoning, sends function_call_output`, async () => {
    const { bodies, urls } = fakeFetch([
      openAiReply("tool"),
      openAiReply("text"),
    ]);
    await twoTurns(provider, provider === "grok" ? "xai-test" : "sk-test");
    assert.ok(
      urls[0]!.startsWith(
        provider === "grok"
          ? "https://api.x.ai/v1/responses"
          : "https://api.openai.com/v1/responses",
      ),
      urls[0],
    );
    const [one, two] = bodies as [Record<string, any>, Record<string, any>];
    assert.equal(one.store, false);
    assert.equal(one.instructions, "SYSTEM");
    assert.equal(one.tools[0].type, "function");
    const types = two.input.map(
      (item: { type?: string; role?: string }) => item.type ?? item.role,
    );
    assert.deepEqual(types, [
      "user",
      "reasoning",
      "function_call",
      "function_call_output",
    ]);
    assert.equal(two.input[3].call_id, "call_1");
  });
}

function geminiReply(kind: "tool" | "text") {
  return json({
    candidates: [
      {
        content: {
          role: "model",
          parts:
            kind === "tool"
              ? [
                  {
                    functionCall: {
                      name: "connect_server",
                      args: { host: "203.0.113.9" },
                    },
                    thoughtSignature: "SIG",
                  },
                ]
              : [{ text: "Done." }],
        },
        finishReason: "STOP",
      },
    ],
  });
}

test("Gemini: function calls, keeps the thought signature, sends functionResponse", async () => {
  const { bodies } = fakeFetch([geminiReply("tool"), geminiReply("text")]);
  await twoTurns("gemini", "AIza-test");
  const [one, two] = bodies as [Record<string, any>, Record<string, any>];
  assert.equal(one.tools[0].functionDeclarations.length, DEPLOY_TOOLS.length);
  assert.ok(one.tools[0].functionDeclarations[0].parametersJsonSchema);
  assert.equal(two.contents.length, 3);
  assert.equal(two.contents[1].parts[0].thoughtSignature, "SIG");
  const response = two.contents[2].parts[0].functionResponse;
  assert.equal(response.name, "connect_server");
  assert.equal(response.id, undefined);
  assert.deepEqual(response.response, { output: "Connected." });
});

test("Claude: an organization key sends the workspace header", async () => {
  let header: string | null = null;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    header = new Headers(init?.headers).get("anthropic-workspace-id");
    return claudeStream("text")();
  }) as typeof fetch;
  const model = await createModel({
    provider: "claude",
    apiKey: "sk-ant-test",
    workspaceId: "wrkspc_123",
    system: "S",
    tools,
  });
  await model.send({ text: "hi" });
  assert.equal(header, "wrkspc_123");
});

test("usage is read the way each provider bills it", async () => {
  const { estimateUsd } = await import("./usage.ts");
  assert.equal(
    estimateUsd("unknown-model", {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
    }),
    null,
  );
  // OpenAI counts cached tokens inside input_tokens: they must not be billed twice.
  fakeFetch([
    json({
      id: "r",
      object: "response",
      status: "completed",
      model: "gpt-6.2-sol",
      output: [
        {
          type: "message",
          id: "m",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: "Hi", annotations: [] }],
        },
      ],
      usage: {
        input_tokens: 1000,
        input_tokens_details: { cached_tokens: 800 },
        output_tokens: 50,
        output_tokens_details: { reasoning_tokens: 30 },
        total_tokens: 1050,
      },
    }),
  ]);
  const openai = await createModel({
    provider: "openai",
    apiKey: "sk-test",
    system: "S",
    tools,
  });
  assert.deepEqual((await openai.send({ text: "hi" })).usage, {
    input: 200,
    output: 50,
    cacheRead: 800,
    cacheWrite: 0,
  });
  // Gemini: thinking tokens are billed as output.
  fakeFetch([
    json({
      candidates: [
        {
          content: { role: "model", parts: [{ text: "Hi" }] },
          finishReason: "STOP",
        },
      ],
      usageMetadata: {
        promptTokenCount: 900,
        cachedContentTokenCount: 600,
        candidatesTokenCount: 40,
        thoughtsTokenCount: 60,
      },
    }),
  ]);
  const gemini = await createModel({
    provider: "gemini",
    apiKey: "AIza-test",
    system: "S",
    tools,
  });
  assert.deepEqual((await gemini.send({ text: "hi" })).usage, {
    input: 300,
    output: 100,
    cacheRead: 600,
    cacheWrite: 0,
  });
});
