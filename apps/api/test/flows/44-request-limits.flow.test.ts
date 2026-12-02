/**
 * What an API process does before it knows who is asking: the assistant's
 * agent routes refuse a caller without the token before reading the body,
 * and only the upload route takes a large one. And request limits that could
 * be walked around: HEAD shares GET's count, spaces count as a search.
 */
// First: the environment, before the API's config is read below.
import { FLOW_AGENT_TOKEN } from "./setup/assistant-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { config } from "../../src/config.ts";
import { perAccountWhenSearching } from "../../src/lib/rate-limits.ts";
import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";

const flow = await startFlowApp();
await flow.app.listen({ port: 0, host: "127.0.0.1" });
const { port } = flow.app.server.address() as AddressInfo;
const uploads = `/v1/assistant/agent/rooms/${crypto.randomUUID()}/uploads?name=a.png&mimeType=image%2Fpng`;

/** Announces 50 MB, sends none of it, and waits for an answer. */
async function answerBeforeBody(headers: Record<string, string>) {
  const request = http.request({
    host: "127.0.0.1",
    port,
    method: "POST",
    path: uploads,
    headers: {
      "content-type": "application/octet-stream",
      "content-length": String(50 * 1024 * 1024),
      ...headers,
    },
  });
  const status = await new Promise<number | "no answer">((resolve) => {
    const timer = setTimeout(() => resolve("no answer"), 3_000);
    request.on("response", (response) => {
      clearTimeout(timer);
      response.resume();
      resolve(response.statusCode!);
    });
    request.on("error", () => {});
    request.flushHeaders();
  });
  request.destroy();
  return status;
}

await test("the agent's routes refuse a caller without the token before reading the body", async () => {
  assert.equal(await answerBeforeBody({}), 401);
  assert.equal(
    await answerBeforeBody({ authorization: "Assistant not-the-token" }),
    401,
  );
  config.ASSISTANT_ENABLED = false;
  try {
    assert.equal(
      await answerBeforeBody({
        authorization: `Assistant ${FLOW_AGENT_TOKEN}`,
      }),
      404,
    );
  } finally {
    config.ASSISTANT_ENABLED = true;
  }
});

await test("only the agent's upload route takes a large body", async () => {
  const send = (url: string) =>
    flow.app.inject({
      method: "POST",
      url,
      headers: {
        authorization: `Assistant ${FLOW_AGENT_TOKEN}`,
        "content-type": "application/octet-stream",
      },
      payload: Buffer.alloc(2 * 1024 * 1024),
    });
  for (const url of ["inbox/ack", "heartbeat", "cards"]) {
    assert.equal(
      (await send(`/v1/assistant/agent/${url}`)).statusCode,
      413,
      url,
    );
  }
  // The upload route reads it (and then does not know the room).
  assert.equal((await send(uploads)).statusCode, 404);
});

await test("HEAD counts against GET's limit", async () => {
  const learner = await signedUpLearner(flow, "headlimit");
  const cookie = [...learner.client.cookies]
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  const ask = async (method: "GET" | "HEAD") =>
    (
      await flow.app.inject({
        method,
        url: "/v1/threads?search=flow",
        headers: { cookie },
      })
    ).statusCode;
  // 60 searches a minute.
  for (let i = 0; i < 30; i += 1) {
    assert.equal(await ask("GET"), 200);
    assert.equal(await ask("HEAD"), 200);
  }
  assert.equal(await ask("HEAD"), 429);
  assert.equal(await ask("GET"), 429);
});

await test("spaces alone count as a search", async () => {
  const { allowList } = perAccountWhenSearching(60, "1 minute", ["search"]);
  const notCounted = (query: object) => allowList({ query } as never);
  assert.equal(notCounted({ search: " " }), false);
  assert.equal(notCounted({ search: "x" }), false);
  assert.equal(notCounted({ search: "" }), true);
  assert.equal(notCounted({}), true);
});

await test("searching a lesson's public discussions has a limit; reading them has none", async () => {
  const url = `/v1/courses/${crypto.randomUUID()}/lessons/${crypto.randomUUID()}/discussions`;
  const visitor = flow.visitor();
  for (let i = 0; i < 60; i += 1) {
    assert.notEqual((await visitor.get(`${url}?search=x`)).status, 429);
  }
  assert.equal((await visitor.get(`${url}?search=x`)).status, 429);
  assert.notEqual((await visitor.get(url)).status, 429);
});

await test("reports, mention search, upload routes and progress have limits", async () => {
  const { client } = await signedUpLearner(flow, "limited");
  const id = crypto.randomUUID();
  for (const [max, method, url] of [
    [20, "POST", "/v1/reports"],
    [60, "POST", `/v1/courses/${id}/moderation/threads/${id}`],
    [120, "GET", `/v1/courses/${id}/moderation/reports`],
    [120, "GET", `/v1/interactions/users/autocomplete?courseId=${id}&query=ab`],
    [30, "POST", "/v1/attachments/complete"],
    [240, "GET", `/v1/discussion-uploads/${id}.png`],
    [120, "POST", `/v1/learning-progress/${id}/batch`],
  ] as const) {
    const bodies: Record<string, object> = {
      "/v1/reports": { targetType: "thread", targetId: id, reason: "spam" },
      "/v1/attachments/complete": { attachmentId: id },
      [`/v1/courses/${id}/moderation/threads/${id}`]: { action: "hide" },
      [`/v1/learning-progress/${id}/batch`]: { items: [] },
    };
    for (let i = 0; i < max; i += 1) {
      const { status, body } = await client.request(method, url, bodies[url]);
      assert.ok(
        status !== 429 && status !== 400,
        `${url}: ${status} after ${i}: ${JSON.stringify(body.error)}`,
      );
    }
    assert.equal(
      (await client.request(method, url, bodies[url])).status,
      429,
      url,
    );
  }
});

await flow.close();
