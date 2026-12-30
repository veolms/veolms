import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { test } from "node:test";

import { webhookAddressCheck } from "./webhook-address.ts";
import {
  failureOfError,
  readRetryAfter,
  sendWebhookRequest,
} from "./webhook-request.ts";

const relaxed = webhookAddressCheck(true);

/** Sends one message to a receiver that answers with `listener`. */
async function sendTo(
  listener: RequestListener,
  options: { timeoutMs?: number; stop?: AbortSignal; host?: string } = {},
) {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    return await sendWebhookRequest({
      url: new URL(`http://${options.host ?? "127.0.0.1"}:${port}/hook?a=b`),
      body: '{"b":1,"a":"é"}',
      headers: { "webhook-id": "evt_1" },
      check: relaxed,
      ...options,
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

await test("the text arrives byte for byte, and any 2xx is a success", async () => {
  let received = "";
  const answer = await sendTo((request, response) => {
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/hook?a=b");
    assert.equal(request.headers["content-type"], "application/json");
    assert.equal(request.headers["webhook-id"], "evt_1");
    assert.equal(request.headers.connection, "close");
    request.setEncoding("utf8");
    request.on("data", (chunk) => (received += chunk));
    request.on("end", () => {
      response.statusCode = 204;
      response.end();
    });
  });
  assert.equal(received, '{"b":1,"a":"é"}');
  assert.equal(answer.status, 204);
  assert.equal(answer.failure, null);
});

await test("a redirect is not followed", async () => {
  let requests = 0;
  const answer = await sendTo((_, response) => {
    requests += 1;
    response.writeHead(302, { location: "/elsewhere" }).end();
  });
  assert.equal(answer.failure, "redirect");
  assert.equal(requests, 1);
});

await test("other answers fail, with what the receiver said and when to come back", async () => {
  const answer = await sendTo((_, response) => {
    response.writeHead(429, { "retry-after": "120" }).end("slow\0 down");
  });
  assert.equal(answer.failure, "status");
  assert.equal(answer.status, 429);
  assert.equal(answer.text, "slow down");
  assert.equal(answer.retryAfterSeconds, 120);
});

await test("only the first 2 KB of an endless answer are read", async () => {
  const answer = await sendTo((_, response) => {
    const timer = setInterval(() => response.write("x".repeat(1000)), 1);
    response.on("close", () => clearInterval(timer));
  });
  assert.equal(answer.failure, null);
  assert.equal(answer.text!.length, 2048);
});

await test("no answer in time, and one that drips", async () => {
  const silent = await sendTo(() => undefined, { timeoutMs: 200 });
  assert.equal(silent.failure, "timeout");
  assert.equal(silent.status, null);

  const dripping = await sendTo(
    (_, response) => {
      const timer = setInterval(() => response.write("x"), 20);
      response.on("close", () => clearInterval(timer));
    },
    { timeoutMs: 300 },
  );
  assert.equal(dripping.status, 200);
  assert.ok(dripping.durationMs < 2_000);
});

await test("more than 16 KB of headers is refused", async () => {
  const server = createTcpServer((socket) => {
    socket.on("error", () => undefined);
    socket.write(`HTTP/1.1 200 OK\r\nx: ${"y".repeat(40_000)}\r\n\r\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const answer = await sendWebhookRequest({
    url: new URL(`http://127.0.0.1:${port}/`),
    body: "{}",
    headers: {},
    check: relaxed,
  });
  server.close();
  assert.equal(answer.failure, "connection");
});

await test("a refused address is never connected to, typed or looked up", async () => {
  let requests = 0;
  const listener: RequestListener = (_, response) => {
    requests += 1;
    response.end();
  };
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const check = webhookAddressCheck(false, async () => [
    { address: "127.0.0.1", family: 4 },
  ]);
  for (const host of ["127.0.0.1", "rebound.test"]) {
    const answer = await sendWebhookRequest({
      url: new URL(`http://${host}:${port}/`),
      body: "{}",
      headers: {},
      check,
    });
    assert.equal(answer.failure, "blocked_address", host);
  }
  server.close();
  assert.equal(requests, 0);
});

await test("cut off by the process stopping: nothing is known, so it rejects", async () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 100);
  await assert.rejects(sendTo(() => undefined, { stop: stop.signal }));
});

await test("why it failed, from the error", () => {
  const of = (code: string) =>
    failureOfError(Object.assign(new Error(), { code }));
  assert.equal(of("ENOTFOUND"), "unknown_host");
  assert.equal(of("EAI_AGAIN"), "connection");
  assert.equal(of("ECONNREFUSED"), "connection");
  assert.equal(of("ETIMEDOUT"), "timeout");
  for (const code of [
    "CERT_HAS_EXPIRED",
    "DEPTH_ZERO_SELF_SIGNED_CERT",
    "ERR_TLS_CERT_ALTNAME_INVALID",
  ])
    assert.equal(of(code), "certificate");
});

await test("Retry-After: seconds, a date, nonsense, and never above a day", () => {
  const now = Date.parse("2026-12-29T10:00:00Z");
  assert.equal(readRetryAfter("120", now), 120);
  assert.equal(readRetryAfter("Tue, 29 Dec 2026 10:05:00 GMT", now), 300);
  assert.equal(readRetryAfter("Tue, 29 Dec 2026 09:00:00 GMT", now), 0);
  assert.equal(readRetryAfter("soon", now), 0);
  assert.equal(readRetryAfter(undefined, now), 0);
  assert.equal(readRetryAfter("999999999", now), 86_400);
});
