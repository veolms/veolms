import assert from "node:assert/strict";
import { test } from "node:test";

import fastifyCompress from "@fastify/compress";
import Fastify from "fastify";

import { answerNotModified } from "./not-modified.ts";

async function taggedApp() {
  const app = Fastify();
  app.addHook("onSend", async (_request, reply, payload) => {
    reply.header("Cache-Control", "private, no-store");
    return payload;
  });
  await app.register(fastifyCompress, { threshold: 1024 });
  const data = { text: "a".repeat(2000) };
  app.get(
    "/answer",
    {
      preHandler: async (request, reply) => {
        if (request.headers["x-signed-out"]) return reply.code(401).send({});
      },
      onSend: answerNotModified,
    },
    async () => data,
  );
  app.get("/missing", { onSend: answerNotModified }, async (_request, reply) =>
    reply.code(404).send(data),
  );
  await app.ready();
  const get = (url: string, headers: Record<string, string> = {}) =>
    app.inject({ method: "GET", url, headers });
  return { app, data, get };
}

void test("an answer asked again with its tag is 304 with no body", async () => {
  const { app, data, get } = await taggedApp();
  const first = await get("/answer");
  assert.equal(first.statusCode, 200);
  assert.deepEqual(first.json(), data);
  const tag = String(first.headers.etag);
  assert.match(tag, /^W\/"[\w-]{43}"$/);
  const hash = tag.slice(3, -1);
  // As sent, without W/, as Caddy rewrites it, and in a list.
  for (const sent of [tag, `"${hash}"`, `"${hash}-gzip"`, `"x", ${tag}`]) {
    const again = await get("/answer", {
      "if-none-match": sent,
      "accept-encoding": "gzip",
    });
    assert.equal(again.statusCode, 304, sent);
    assert.equal(again.body, "", sent);
    assert.equal(again.headers.etag, tag);
    assert.equal(again.headers["cache-control"], "private, no-store");
  }
  const changed = await get("/answer", { "if-none-match": 'W/"other"' });
  assert.equal(changed.statusCode, 200);
  assert.deepEqual(changed.json(), data);
  // The tag is the same whether the body travels compressed or not.
  const zipped = await get("/answer", { "accept-encoding": "gzip" });
  assert.equal(zipped.headers["content-encoding"], "gzip");
  assert.equal(zipped.headers.etag, tag);
  await app.close();
});

void test("the route's checks still run first, and only a 200 is tagged", async () => {
  const { app, get } = await taggedApp();
  const tag = String((await get("/answer")).headers.etag);
  const refused = await get("/answer", {
    "x-signed-out": "1",
    "if-none-match": tag,
  });
  assert.equal(refused.statusCode, 401);
  const missing = await get("/missing", { "if-none-match": tag });
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.headers.etag, undefined);
  await app.close();
});
