import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { test } from "node:test";

import Fastify from "fastify";

import { pathOnly, requestLogSerializers } from "./request-log.ts";

test("pathOnly drops the query string and the fragment", () => {
  assert.equal(pathOnly("/relay?code=a&state=b"), "/relay");
  assert.equal(pathOnly("/relay#x"), "/relay");
  assert.equal(pathOnly("/relay"), "/relay");
  assert.equal(pathOnly(undefined), undefined);
});

test("a request log line has no query string, so no OAuth code or state", async () => {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  const app = Fastify({
    logger: { serializers: requestLogSerializers, stream },
  });
  app.get("/auth/callback", async () => ({ ok: true }));

  const response = await app.inject({
    method: "GET",
    url: "/auth/callback?code=SECRET&state=SECRET",
  });
  assert.equal(response.statusCode, 200);
  await app.close();

  const output = lines.join("");
  assert.match(output, /\/auth\/callback/u);
  assert.match(output, /"method":"GET"/u);
  assert.doesNotMatch(output, /SECRET/u);
});
