/**
 * Storage keys in the server's own settings: the setup page cannot replace
 * them, so a site with a known setup key is never pointed at another bucket.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

// Its own database, so the other flow files keep their administrator.
const base = new URL(
  process.env.FLOW_TEST_DATABASE_URL ??
    "postgresql://veolms:veolms@localhost:5433/veolms_flow_test",
);
base.pathname += "_setup_keys";
process.env.FLOW_TEST_DATABASE_URL = base.toString();

const { FLOW_DATABASE_URL } = await import("./setup/flow-env.ts");
const { rebuildTestDatabase } = await import("./setup/flow-database.ts");
await rebuildTestDatabase(FLOW_DATABASE_URL, { fixtures: false });
const { startFlowApp } = await import("./setup/flow-app.ts");

const flow = await startFlowApp();

await test("storage set on the server cannot be changed from the setup page", async () => {
  const browser = flow.visitor();
  await browser.post("/v1/auth/verify-token", {
    token: process.env.SETUP_TOKEN,
  });
  const refused = await browser.post("/v1/auth/setup/storage", {
    provider: "s3",
    region: "us-east-1",
    bucket: "someone-elses-bucket",
    accessKeyId: "id",
    secretAccessKey: "secret",
  });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error?.code, "STORAGE_SET_ON_SERVER");
  const rows = await flow.database
    .selectFrom("self_host_storage_settings")
    .select("id")
    .execute();
  assert.equal(rows.length, 0);
});

await flow.close();
