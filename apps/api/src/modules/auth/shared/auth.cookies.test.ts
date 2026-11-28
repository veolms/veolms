import assert from "node:assert/strict";
import { test } from "node:test";
import fastifyCookie from "@fastify/cookie";
import Fastify from "fastify";

import { setOauthStateCookie, setSessionCookie } from "./auth.cookies.ts";

/**
 * Production runs with NODE_ENV=development, so cookies must not depend on
 * it: behind the proxy (X-Forwarded-Proto: https) they are Secure, over
 * plain local HTTP they are not (the browser would drop them).
 */
async function cookiesFor(forwardedProto?: string) {
  // The proxy is named by address: Fastify 5.12 no longer accepts a hop count.
  const app = Fastify({ trustProxy: "127.0.0.1" });
  await app.register(fastifyCookie, { secret: "x".repeat(32) });
  app.get("/session", async (_request, reply) => {
    setSessionCookie(reply, "token");
    setOauthStateCookie(reply, { state: "s", provider: "google" });
    return {};
  });
  const response = await app.inject({
    url: "/session",
    headers: forwardedProto ? { "x-forwarded-proto": forwardedProto } : {},
  });
  await app.close();
  const header = response.headers["set-cookie"];
  return Array.isArray(header) ? header : [String(header)];
}

await test("cookies set over HTTPS behind the proxy are Secure", async () => {
  const cookies = await cookiesFor("https");
  assert.equal(cookies.length, 2);
  for (const cookie of cookies) {
    assert.match(cookie, /; Secure/);
    assert.match(cookie, /; HttpOnly/);
    assert.match(cookie, /; SameSite=Lax/);
  }
});

await test("cookies set over plain HTTP are not Secure", async () => {
  for (const cookie of await cookiesFor()) {
    assert.doesNotMatch(cookie, /; Secure/);
  }
});
