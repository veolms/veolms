import assert from "node:assert/strict";
import { test } from "node:test";
import fastifyRateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { AppError } from "../../lib/errors.ts";
import { submitLimit } from "./submit-limit.ts";

void test("over the submit limit, the answer says when the next one is taken", async () => {
  const app = Fastify();
  await app.register(fastifyRateLimit, { global: false });
  app.setErrorHandler((error, _request, reply) =>
    error instanceof AppError
      ? reply.status(error.statusCode).send({ error: error.error })
      : reply.status(500).send(),
  );
  app.post(
    "/submissions",
    {
      config: { rateLimit: { max: 1, timeWindow: "1 hour", ...submitLimit } },
    },
    async () => ({ ok: true }),
  );
  const send = () => app.inject({ method: "POST", url: "/submissions" });
  assert.equal((await send()).statusCode, 200);
  const refused = await send();
  assert.equal(refused.statusCode, 429);
  const { error } = refused.json<{
    error: { code: string; details: { retryAfterSeconds: number } };
  }>();
  assert.equal(error.code, "RATE_LIMIT_EXCEEDED");
  const { retryAfterSeconds } = error.details;
  assert.ok(retryAfterSeconds > 3590 && retryAfterSeconds <= 3600);
  await app.close();
});
