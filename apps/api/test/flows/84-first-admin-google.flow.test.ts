/**
 * First administrator through the installer's "sign in with Google" link.
 * The VeoLMS sign-in service is played by a small local server: it hands back
 * a Google identity for one good ticket and refuses everything else.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

// Its own database, so the other flow files keep their administrator.
const base = new URL(
  process.env.FLOW_TEST_DATABASE_URL ??
    "postgresql://veolms:veolms@localhost:5433/veolms_flow_test",
);
base.pathname += "_google_setup";
process.env.FLOW_TEST_DATABASE_URL = base.toString();
process.env.ACADEMY_NAME = "Installer Academy";

let verifyBody: Record<string, string> | null = null;
const idService = createServer((request, response) => {
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    const body = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    if (
      request.url === "/v1/self-host/verify" &&
      body.ticket === "good-ticket"
    ) {
      verifyBody = body;
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          email: "Owner@Flow.test",
          name: "Google Owner",
          emailVerified: true,
        }),
      );
      return;
    }
    response.statusCode = 401;
    response.end("{}");
  });
});
await new Promise<void>((resolve) => idService.listen(0, "127.0.0.1", resolve));
const idUrl = `http://127.0.0.1:${(idService.address() as AddressInfo).port}`;
process.env.VEOLMS_ID_URL = idUrl;

const { FLOW_DATABASE_URL } = await import("./setup/flow-env.ts");
const { rebuildTestDatabase } = await import("./setup/flow-database.ts");
await rebuildTestDatabase(FLOW_DATABASE_URL, { fixtures: false });
const { startFlowApp } = await import("./setup/flow-app.ts");

const flow = await startFlowApp();
const setupKey = process.env.SETUP_TOKEN;

await test("the link needs the setup key and points at the VeoLMS sign-in service", async () => {
  const refused = await flow
    .visitor()
    .post("/v1/auth/setup/google/start", { token: "not-the-key" });
  assert.equal(refused.status, 401);

  const started = await flow
    .visitor()
    .post<{ url: string }>("/v1/auth/setup/google/start", { token: setupKey });
  assert.equal(started.status, 200, JSON.stringify(started.body.error));
  const link = new URL(started.body.data?.url ?? "");
  assert.equal(link.origin, idUrl);
  assert.equal(link.pathname, "/v1/self-host/google");
  assert.ok(link.searchParams.get("state"));
  assert.ok(
    link.searchParams.get("return")?.endsWith("/v1/auth/setup/google/callback"),
  );
});

await test("a forged state, or a ticket the service refuses, creates no one", async () => {
  const started = await flow
    .visitor()
    .post<{ url: string }>("/v1/auth/setup/google/start", { token: setupKey });
  const state = new URL(started.body.data?.url ?? "").searchParams.get("state");

  const forged = await flow
    .visitor()
    .get(`/v1/auth/setup/google/callback?state=abc.def&ticket=good-ticket`);
  assert.equal(forged.status, 401);
  assert.equal(forged.body.error?.code, "GOOGLE_SETUP_STATE_INVALID");

  const refused = await flow
    .visitor()
    .get(`/v1/auth/setup/google/callback?state=${state}&ticket=bad-ticket`);
  assert.equal(refused.status, 401);
  assert.equal(refused.body.error?.code, "GOOGLE_SETUP_REJECTED");

  // Setup is still open.
  const open = await flow
    .visitor()
    .post("/v1/auth/verify-token", { token: setupKey });
  assert.equal(open.status, 200);
});

await test("signing in with Google creates the owner, signs them in and locks setup", async () => {
  const started = await flow
    .visitor()
    .post<{ url: string }>("/v1/auth/setup/google/start", { token: setupKey });
  const state = new URL(started.body.data?.url ?? "").searchParams.get("state");

  const browser = flow.visitor();
  const done = await browser.get(
    `/v1/auth/setup/google/callback?state=${state}&ticket=good-ticket`,
  );
  assert.equal(done.status, 302);
  assert.equal(done.headers.location, "/");
  // The service is told which academy the ticket is for.
  assert.ok(verifyBody?.domain);

  const me = await browser.get<{ roles: string[]; email: string }>(
    "/v1/auth/me",
  );
  assert.equal(me.status, 200);
  assert.ok(me.body.data?.roles.includes("admin"));
  assert.equal(me.body.data?.email, "owner@flow.test");

  const again = await flow
    .visitor()
    .post("/v1/auth/verify-token", { token: setupKey });
  assert.equal(again.status, 403);

  const replay = await flow
    .visitor()
    .get(`/v1/auth/setup/google/callback?state=${state}&ticket=good-ticket`);
  assert.equal(replay.status, 403);
});

await flow.close();
idService.close();
