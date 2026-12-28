/**
 * First-administrator setup on a database that holds only what the
 * migrations create, as on a new install: the migrations seed system users
 * (the assistant, the notices sender), and those must not count as "someone
 * already set this academy up".
 */
import assert from "node:assert/strict";
import { test } from "node:test";

// Its own database, so the other flow files keep their administrator.
const base = new URL(
  process.env.FLOW_TEST_DATABASE_URL ??
    "postgresql://veolms:veolms@localhost:5433/veolms_flow_test",
);
base.pathname += "_setup";
process.env.FLOW_TEST_DATABASE_URL = base.toString();
// The name the installer was given; the setup page does not ask for it again.
process.env.ACADEMY_NAME = "Installer Academy";

const { FLOW_DATABASE_URL } = await import("./setup/flow-env.ts");
const { rebuildTestDatabase } = await import("./setup/flow-database.ts");
await rebuildTestDatabase(FLOW_DATABASE_URL, { fixtures: false });
const { startFlowApp } = await import("./setup/flow-app.ts");

const flow = await startFlowApp();
const setupKey = process.env.SETUP_TOKEN;

await test("a wrong setup key is refused", async () => {
  const browser = flow.visitor();
  const response = await browser.post("/v1/auth/verify-token", {
    token: "not-the-key",
  });
  assert.equal(response.status, 401);
  assert.equal(response.body.error?.code, "INVALID_SETUP_TOKEN");
});

await test("the first administrator is created on a new install, and setup then locks", async () => {
  const browser = flow.visitor();
  assert.equal(
    (await browser.post("/v1/auth/verify-token", { token: setupKey })).status,
    200,
  );

  const registered = await browser.post("/v1/auth/creator/register", {
    name: "First Admin",
    email: "first-admin@flow.test",
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.body.error));

  // As the setup page does: no name sent, so the installer's name is used.
  const academy = await browser.post<{ name: string }>("/v1/auth/academy", {});
  assert.equal(academy.status, 200, JSON.stringify(academy.body.error));
  assert.equal(academy.body.data?.name, "Installer Academy");
  assert.equal((await browser.post("/v1/auth/setup/finish")).status, 200);

  const me = await browser.get<{ roles: string[] }>("/v1/auth/me");
  assert.equal(me.status, 200);
  assert.ok(me.body.data?.roles.includes("admin"));

  // Every visitor's pages are given this academy's name, not a built-in one.
  const shown = await flow.visitor().get<{
    academy: { name: string; originalBrand: boolean };
  }>("/v1/platform/public-settings");
  assert.equal(shown.body.data?.academy.name, "Installer Academy");
  assert.equal(shown.body.data?.academy.originalBrand, false);

  const again = await flow
    .visitor()
    .post("/v1/auth/verify-token", { token: setupKey });
  assert.equal(again.status, 403);
  assert.equal(again.body.error?.code, "SETUP_ALREADY_COMPLETED");
});

await flow.close();
