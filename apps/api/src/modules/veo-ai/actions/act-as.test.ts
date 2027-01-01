import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify, { type FastifyRequest } from "fastify";

import { AppError, registerErrorHandler } from "@veolms/api-core";
import { createAuthMiddleware } from "../../../middlewares/auth.middleware.ts";
import { createActAs } from "./act-as.ts";

const person = {
  id: "teacher-1",
  roles: ["instructor"],
  mfaMandatory: true,
  totpEnabled: true,
  passkeyEnabled: false,
};

/** The real guards on a small app; no cookie signs anybody in. */
async function build() {
  const app = Fastify();
  registerErrorHandler(app);
  app.addHook("onRequest", async (request) => {
    (request as { cookies: Record<string, string> }).cookies = {};
  });
  const guards = createAuthMiddleware({
    authenticate: async () => null,
  } as never);
  const signedIn = [
    guards.authenticate,
    guards.requireAuthenticated,
    guards.requireMfaVerified,
  ];
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let entered = () => {};
  const inside = new Promise<void>((resolve) => (entered = resolve));

  app.post("/v1/echo", { preHandler: signedIn }, async (request) => ({
    success: true,
    data: { who: request.user!.id, ip: request.ip, body: request.body },
  }));
  app.get("/v1/slow", { preHandler: signedIn }, async () => {
    entered();
    await held;
    return { success: true, data: "slow" };
  });
  app.get(
    "/v1/account",
    { preHandler: [guards.authenticate, guards.requireSession] },
    async () => ({ success: true, data: "secret" }),
  );
  app.delete("/v1/no", { preHandler: signedIn }, async () => {
    throw new AppError(403, "FORBIDDEN", "Not yours.", [
      { path: "id", message: "someone else's" },
    ]);
  });
  app.get("/v1/broken", { preHandler: signedIn }, async () => {
    throw new Error("the database password is hunter2");
  });
  app.post(
    "/v1/nothing",
    { preHandler: signedIn },
    async (_request: FastifyRequest, reply) => reply.code(204).send(),
  );
  await app.ready();

  const actAs = createActAs({
    app,
    loadUser: async (id) => (id === person.id ? (person as never) : null),
  });
  return {
    app,
    release,
    inside,
    api: actAs({
      id: person.id,
      connectionId: "c-1",
      ip: "203.0.113.9",
    }),
    actAs,
  };
}

await test("a route called for a person sees that person, their address and the body", async () => {
  const { app, api } = await build();
  assert.deepEqual(
    await api.send({ method: "POST", path: "/echo", body: { title: "Hi" } }),
    { who: "teacher-1", ip: "203.0.113.9", body: { title: "Hi" } },
  );
  assert.equal(
    await api.send({ method: "POST", path: "/nothing" }),
    null,
    "an empty answer",
  );
  await app.close();
});

await test("another request that arrives meanwhile is not signed in", async () => {
  const { app, api, inside, release } = await build();
  const slow = api.get("/slow");
  await inside;
  const stranger = await app.inject({ method: "GET", url: "/v1/slow" });
  assert.equal(stranger.statusCode, 401);
  release();
  assert.equal(await slow, "slow");
  const after = await app.inject({ method: "GET", url: "/v1/account" });
  assert.equal(after.statusCode, 401);
  await app.close();
});

await test("account settings, which want a browser sign-in, refuse it", async () => {
  const { app, api } = await build();
  await assert.rejects(api.get("/account"), { code: "SESSION_REQUIRED" });
  await app.close();
});

await test("a refusal keeps its status, code and issues; a fault says nothing", async () => {
  const { app, api } = await build();
  await assert.rejects(
    api.send({ method: "DELETE", path: "/no" }),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 403 &&
      error.code === "FORBIDDEN" &&
      error.message === "Not yours." &&
      error.issues?.[0]?.path === "id",
  );
  await assert.rejects(
    api.get("/broken"),
    (error: unknown) =>
      !(error instanceof AppError) && !String(error).includes("hunter2"),
  );
  await app.close();
});

await test("a person whose account is gone cannot act", async () => {
  const { app, actAs } = await build();
  await assert.rejects(actAs({ id: "gone" }).get("/slow"), {
    code: "UNAUTHORIZED",
  });
  await app.close();
});
