/**
 * A chat with the Veo Agent for the flow tests that are about it: a stand-in
 * for Jev that answers what a test tells it to, and the calls a person's
 * page makes. The test file imports veo-agent-env.ts and flow-env.ts first.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";

import { VEO_AGENT_USER_ID } from "@veolms/database";

import { setAiProviderForTests } from "../../../src/modules/ai/index.ts";
import type { AiDecisionAnswer } from "../../../src/modules/ai/providers/provider.ts";
import type { FlowClient, startFlowApp } from "./flow-app.ts";

export type Card = {
  id: string;
  roomId: string;
  sourceSeq: number;
  messageSeq: number | null;
  kind: "task" | "ticket" | "ask" | "message";
  state: string;
  draft: Record<string, unknown> | null;
  question: {
    text: string;
    options: Array<{ id: string; label: string }>;
  } | null;
  result: {
    id: string;
    number: number | null;
    path: string;
    leftOutFiles?: string[];
  } | null;
  failure: string | null;
  version: number;
};

/** Question id to the option Jev picks; the first option when not said. */
export type Picks = Record<string, string>;

export function ok<T>(
  response: { status: number; body: { data?: T; error?: unknown } },
  status = 200,
): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

export const pause = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Jev as the test needs it. `read` gets the words it was sent and says what
 * it picks; throwing is Jev being down. `asked` keeps every request.
 */
export function standInForJev(
  read: (words: string) => Picks | Promise<Picks>,
  /** DeepSeek, for the tests that have texts written: it answers in JSON. */
  writeText?: (request: {
    system: string;
    user: string;
    signal?: AbortSignal;
  }) => object | Promise<object>,
) {
  const asked: Array<{ words: string; questions: string[] }> = [];
  setAiProviderForTests(() => ({
    async generateJson(request) {
      if (!writeText) throw new Error("no text is asked for here");
      const answer = await writeText(request);
      return {
        text: JSON.stringify(answer),
        model: request.model,
        ending: "complete" as const,
        usage: {
          inputTokens: 200,
          outputTokens: 40,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      };
    },
    async decide(request) {
      const words = request.input
        .map((part) => part.text)
        .join("\n")
        .split("\n")
        .slice(1)
        .join("\n");
      asked.push({ words, questions: Object.keys(request.questions) });
      const picks = await read(words);
      return {
        model: request.model,
        usage: {
          inputTokens: 100,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
        answers: Object.fromEntries(
          Object.entries(request.questions).map(([id, question]) => {
            if (question.type === "score") {
              return [id, { type: "score", score: 1, confidence: 0.9 }];
            }
            const options = Object.keys(question.options);
            const choice = picks[id] ?? options[0]!;
            return [
              id,
              {
                type: "choice",
                choice,
                confidence: 0.9,
                probabilities: Object.fromEntries(
                  options.map((option) => [
                    option,
                    option === choice ? 0.9 : 0.1 / (options.length - 1 || 1),
                  ]),
                ),
              },
            ];
          }),
        ) as Record<string, AiDecisionAnswer>,
      };
    },
  }));
  return asked;
}

export async function switchAiOn(admin: FlowClient) {
  ok(
    await admin.put("/v1/platform/ai-providers/typesafe", {
      apiKey: "ts-flow-test-key-0000000000000110",
    }),
  );
  ok(await admin.patch("/v1/platform/ai-settings", { enabled: true }));
}

/** DeepSeek's key too: it writes texts once its switches are on. */
export async function connectWriter(admin: FlowClient) {
  ok(
    await admin.put("/v1/platform/ai-providers/fireworks", {
      apiKey: "fw_flow-test-key-0000000000000122",
    }),
  );
}

export async function openChat(client: FlowClient) {
  return ok<{ roomId: string }>(
    await client.post("/v1/veo-agent/conversation", {}),
  ).roomId;
}

export async function cardsOf(client: FlowClient, roomId: string) {
  return ok<{ cards: Card[] }>(
    await client.get(`/v1/veo-agent/cards?roomId=${roomId}`),
  ).cards;
}

/** What the agent has said in this chat, oldest first. */
export async function agentSaid(client: FlowClient, roomId: string) {
  return ok<{ messages: Array<{ body: string; sender: { id: string } }> }>(
    await client.get(`/v1/chat/rooms/${roomId}/messages`),
  )
    .messages.filter((message) => message.sender.id === VEO_AGENT_USER_ID)
    .map((message) => message.body);
}

export type TestFile = {
  kind: "image" | "video" | "audio" | "file";
  name: string;
  mimeType: string;
  bytes: Buffer;
};

export const screenshot = (name = "screen.png"): TestFile => ({
  kind: "image",
  name,
  mimeType: "image/png",
  bytes: Buffer.from(`a picture called ${name}`),
});

type Flow = Awaited<ReturnType<typeof startFlowApp>>;

/** Uploads a file into the chat, as the page does; the response of the ask. */
export async function startUpload(
  client: FlowClient,
  roomId: string,
  file: TestFile,
) {
  return await client.post<{ uploadId: string; uploadUrl: string }>(
    `/v1/chat/rooms/${roomId}/uploads`,
    {
      kind: file.kind,
      name: file.name,
      mimeType: file.mimeType,
      size: file.bytes.length,
    },
  );
}

export async function write(
  flow: Flow,
  client: FlowClient,
  roomId: string,
  body: string,
  files: TestFile[] = [],
) {
  const attachmentIds: string[] = [];
  for (const file of files) {
    const started = ok(await startUpload(client, roomId, file));
    flow.storage.upload(started.uploadUrl, file.bytes);
    ok(await client.post(`/v1/chat/uploads/${started.uploadId}/complete`));
    attachmentIds.push(started.uploadId);
  }
  // Chat limits how fast one person sends: wait out a "try again".
  for (let attempt = 0; ; attempt += 1) {
    const sent = await client.post<{ message: { seq: number } }>(
      `/v1/chat/rooms/${roomId}/messages`,
      { clientId: crypto.randomUUID(), body, attachmentIds },
    );
    if (sent.status === 429 && attempt < 5) {
      await pause(3000);
      continue;
    }
    return ok(sent, 201).message.seq;
  }
}

/** The card the agent makes for a message, once its chat message is there. */
export async function cardFor(
  client: FlowClient,
  roomId: string,
  seq: number,
): Promise<Card> {
  for (let wait = 0; wait < 100; wait += 1) {
    const card = (await cardsOf(client, roomId)).find(
      (one) => one.sourceSeq === seq && one.messageSeq,
    );
    if (card) return card;
    await pause(100);
  }
  assert.fail("the agent made no card");
}

/** Waits until the agent has said something new that matches. */
export async function hears(
  client: FlowClient,
  roomId: string,
  before: number,
  expected: RegExp,
) {
  for (let wait = 0; wait < 100; wait += 1) {
    const said = (await agentSaid(client, roomId)).slice(before);
    const reply = said.find((one) => expected.test(one));
    if (reply) return reply;
    await pause(100);
  }
  assert.fail(`the agent never said ${expected}`);
}

export const onCard = (client: FlowClient, path: string, body: object = {}) =>
  client.post<{ card: Card }>(`/v1/veo-agent/cards/${path}`, body);

/**
 * Confirm copies the chat's files through signed links, which here point
 * nowhere: `answer` gives the download for each (null: it cannot be read).
 */
export async function withFileDownloads<T>(
  answer: (url: string) => Buffer | null,
  run: () => Promise<T>,
): Promise<T> {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (!url.startsWith(process.env.STORAGE_ENDPOINT!)) {
      return await realFetch(input, init);
    }
    const bytes = answer(url);
    return bytes
      ? new Response(new Uint8Array(bytes))
      : new Response("gone", { status: 404 });
  };
  try {
    return await run();
  } finally {
    globalThis.fetch = realFetch;
  }
}
