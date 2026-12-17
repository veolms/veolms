import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";

import { createAuthMiddleware } from "./auth.middleware.ts";

const tokenUser = { id: "u1", roles: ["student"] };
const cookieUser = { id: "u2", roles: ["student"] };

async function ask(headers: Record<string, string>) {
  const middleware = createAuthMiddleware({
    authenticate: async (cookie: string) =>
      cookie === "learner"
        ? { user: cookieUser, session: { mfa_verified: true } }
        : null,
    authenticateEditorBearer: async (token: string) =>
      token === "veo_ed_ok" ? { user: tokenUser } : null,
  } as never);
  const app = Fastify();
  app.addHook("onRequest", async (request) => {
    (request as { cookies: Record<string, string> }).cookies = {
      ...(headers["x-session"]
        ? { "veolms-session": headers["x-session"] }
        : {}),
    };
  });
  app.get(
    "/notes",
    { preHandler: [middleware.authenticate, middleware.adoptEditorBearer] },
    async (request) => ({ user: request.user?.id ?? null }),
  );
  const response = await app.inject({ method: "GET", url: "/notes", headers });
  await app.close();
  return { status: response.statusCode, body: response.json() };
}

await test("a token becomes the user and never a 401", async () => {
  const answer = await ask({ authorization: "Bearer veo_ed_ok" });
  assert.equal(answer.status, 200);
  assert.equal(answer.body.user, "u1");
});

await test("a cookie user is kept over a token", async () => {
  const answer = await ask({
    "x-session": "learner",
    authorization: "Bearer veo_ed_ok",
  });
  assert.equal(answer.status, 200);
  assert.equal(answer.body.user, "u2");
});

await test("no cookie and no token passes on with no user", async () => {
  const answer = await ask({});
  assert.equal(answer.status, 200);
  assert.equal(answer.body.user, null);
});
