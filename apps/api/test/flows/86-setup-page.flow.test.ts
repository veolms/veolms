/**
 * The setup page on a server with no storage keys: how far setup has got,
 * connecting storage, and Google sign-in that comes back to the page. Object
 * storage and the VeoLMS sign-in service are played by small local servers.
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
base.pathname += "_setup_page";
process.env.FLOW_TEST_DATABASE_URL = base.toString();
process.env.ACADEMY_NAME = "Installer Academy";

async function listen(server: ReturnType<typeof createServer>) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const idService = createServer((request, response) => {
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    response.setHeader("content-type", "application/json");
    if (request.url === "/v1/self-host/status") return response.end("{}");
    if (raw && JSON.parse(raw).ticket === "good-ticket") {
      return response.end(
        JSON.stringify({ email: "owner@flow.test", emailVerified: true }),
      );
    }
    response.statusCode = 401;
    response.end("{}");
  });
});
process.env.VEOLMS_ID_URL = await listen(idService);

/** What the storage was asked, as "METHOD /bucket/key". */
const stored: string[] = [];
const objectStorage = createServer((request, response) => {
  const path = (request.url ?? "").split("?")[0] ?? "";
  const bucket = path.split("/")[1];
  stored.push(`${request.method} ${path}`);
  const refuse = (status: number, code: string) => {
    response.statusCode = status;
    response.setHeader("content-type", "application/xml");
    response.end(
      `<?xml version="1.0"?><Error><Code>${code}</Code><Message>provider-text</Message></Error>`,
    );
  };
  request.resume();
  request.on("end", () => {
    if (request.headers.authorization?.includes("Credential=wrong-secret/")) {
      return refuse(403, "SignatureDoesNotMatch");
    }
    if (bucket === "missing-bucket") return refuse(404, "NoSuchBucket");
    if (bucket === "far-bucket") return refuse(301, "PermanentRedirect");
    if (bucket === "keep-bucket" && request.method === "DELETE") {
      return refuse(403, "AccessDenied");
    }
    response.statusCode = request.method === "DELETE" ? 204 : 200;
    response.end();
  });
});
const storageUrl = await listen(objectStorage);

const { FLOW_DATABASE_URL } = await import("./setup/flow-env.ts");
delete process.env.STORAGE_ACCESS_KEY_ID;
delete process.env.STORAGE_SECRET_ACCESS_KEY;
const { rebuildTestDatabase } = await import("./setup/flow-database.ts");
await rebuildTestDatabase(FLOW_DATABASE_URL, { fixtures: false });
const { startFlowApp } = await import("./setup/flow-app.ts");
const { config } = await import("../../src/config.ts");
const { loadSavedStorage } =
  await import("../../src/modules/auth/setup/setup-storage.ts");

const flow = await startFlowApp();
const setupKey = process.env.SETUP_TOKEN;
const browser = flow.visitor();
const owner = flow.visitor();

const connection = {
  provider: "other",
  endpoint: storageUrl,
  region: "auto",
  bucket: "academy-bucket",
  accessKeyId: "flow-key-id",
  secretAccessKey: "flow-secret-value",
};

async function statusFor(client: typeof browser) {
  const response = await client.get<Record<string, unknown>>(
    "/v1/auth/setup/status",
  );
  assert.equal(response.status, 200, JSON.stringify(response.body.error));
  return response.body.data;
}

async function startFromPage(client: typeof browser) {
  const started = await client.post<{ url: string }>(
    "/v1/auth/setup/google/start",
    { academyName: "Typed Academy" },
  );
  assert.equal(started.status, 200, JSON.stringify(started.body.error));
  return new URL(started.body.data?.url ?? "").searchParams.get("state");
}

await test("the status starts locked, and storage needs a setup session", async () => {
  assert.deepEqual(await statusFor(browser), {
    setupCompleted: false,
    unlocked: false,
    adminCreated: false,
    academyName: "Installer Academy",
    idServiceAvailable: true,
    storageConfigured: false,
  });
  const refused = await browser.post("/v1/auth/setup/storage", connection);
  assert.equal(refused.status, 401);
  const noKey = await browser.post("/v1/auth/setup/google/start", {
    academyName: "Intruder",
  });
  assert.equal(noKey.status, 401);

  await browser.post("/v1/auth/verify-token", { token: setupKey });
  assert.equal((await statusFor(browser))?.unlocked, true);
});

await test("storage that fails the test write is refused in plain words", async () => {
  const cases = [
    [{ accessKeyId: "wrong-secret" }, /Secret Access Key does not match/u],
    [{ bucket: "missing-bucket" }, /bucket was not found/u],
    [{ bucket: "far-bucket" }, /another region/u],
    [{ bucket: "keep-bucket" }, /write to the bucket but not delete/u],
    [{ endpoint: "http://127.0.0.1:9" }, /Could not reach/u],
  ] as const;
  for (const [change, message] of cases) {
    const response = await browser.post("/v1/auth/setup/storage", {
      ...connection,
      ...change,
    });
    assert.equal(response.status, 400, JSON.stringify(response.body));
    assert.equal(response.body.error?.code, "STORAGE_CONNECTION_FAILED");
    assert.match(response.body.error?.message ?? "", message);
    const body = JSON.stringify(response.body);
    for (const secret of [
      "provider-text",
      "flow-secret-value",
      "flow-key-id",
    ]) {
      assert.ok(!body.includes(secret), body);
    }
  }
  assert.equal((await statusFor(browser))?.storageConfigured, false);
});

await test("a Google sign-in that fails goes back to the setup page", async () => {
  const state = await startFromPage(browser);
  const url = `/v1/auth/setup/google/callback?state=${state}&ticket=bad-ticket`;
  const page = await flow
    .visitor()
    .request("GET", url, undefined, { accept: "text/html,*/*" });
  assert.equal(page.status, 302);
  assert.equal(page.headers.location, "/setup?google=failed");
  assert.equal((await flow.visitor().get(url)).status, 401);
});

await test("Google from the setup page makes the owner and leaves setup open", async () => {
  const state = await startFromPage(browser);
  const done = await owner.get(
    `/v1/auth/setup/google/callback?state=${state}&ticket=good-ticket`,
  );
  assert.equal(done.status, 302);
  assert.equal(done.headers.location, "/setup");
  assert.ok(await owner.whoAmI());
  const status = await statusFor(owner);
  assert.equal(status?.setupCompleted, false);
  assert.equal(status?.unlocked, true);
  assert.equal(status?.adminCreated, true);
  assert.equal(status?.academyName, "Typed Academy");
});

await test("connected storage is used at once, saved encrypted, and loaded again", async () => {
  stored.length = 0;
  const response = await owner.post("/v1/auth/setup/storage", connection);
  assert.equal(response.status, 200, JSON.stringify(response.body.error));
  assert.match(stored[0] ?? "", /^PUT \/academy-bucket\/public\//u);
  assert.equal(stored[1], stored[0]?.replace("PUT", "DELETE"));

  const row = await flow.database
    .selectFrom("self_host_storage_settings")
    .selectAll()
    .executeTakeFirstOrThrow();
  assert.ok(!JSON.stringify(row).includes("flow-secret-value"));
  assert.equal(config.STORAGE_BUCKET, "academy-bucket");
  assert.equal(config.STORAGE_SECRET_ACCESS_KEY, "flow-secret-value");
  assert.equal(config.STORAGE_FORCE_PATH_STYLE, true);
  assert.equal(flow.services.storage.getBucket(), "academy-bucket");
  assert.equal((await statusFor(owner))?.storageConfigured, true);

  const errors: string[] = [];
  const logger = {
    error: (_details: object, message: string) => errors.push(message),
  };
  const forget = () =>
    Object.assign(config, {
      STORAGE_BUCKET: "veolms",
      STORAGE_ACCESS_KEY_ID: undefined,
      STORAGE_SECRET_ACCESS_KEY: undefined,
    });
  forget();
  await loadSavedStorage(flow.database, logger);
  assert.equal(config.STORAGE_BUCKET, "academy-bucket");
  assert.equal(config.STORAGE_SECRET_ACCESS_KEY, "flow-secret-value");
  assert.deepEqual(errors, []);

  forget();
  await flow.database
    .updateTable("self_host_storage_settings")
    .set({ secret_access_key_encrypted: "00:00:00" })
    .execute();
  await loadSavedStorage(flow.database, logger);
  assert.equal(config.STORAGE_ACCESS_KEY_ID, undefined);
  assert.equal(errors.length, 1);

  // Connecting again repairs it.
  const again = await owner.post("/v1/auth/setup/storage", connection);
  assert.equal(again.status, 200, JSON.stringify(again.body.error));
});

await test("an upload route built before storage was connected uses it", async () => {
  // Take off the flow app's in-memory stand-in, so this reaches the bucket.
  const storage = flow.services.storage as unknown as Record<string, unknown>;
  delete storage.putObjectStream;
  delete storage.getObject;
  stored.length = 0;
  const boundary = "flow-boundary";
  const uploaded = await owner.request<{ id: string }>(
    "POST",
    "/v1/support/attachments",
    [
      `--${boundary}`,
      'content-disposition: form-data; name="file"; filename="note.txt"',
      "content-type: text/plain",
      "",
      "hello",
      `--${boundary}--`,
      "",
    ].join("\r\n"),
    { "content-type": `multipart/form-data; boundary=${boundary}` },
  );
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body.error));
  const put = stored.find((line) => line.startsWith("PUT "));
  assert.match(put ?? "", /^PUT \/academy-bucket\/protected\//u);

  const read = await owner.get(
    `/v1/support/attachments/${uploaded.body.data?.id}`,
  );
  assert.equal(read.status, 200, JSON.stringify(read.body.error));
  assert.ok(stored.includes(put!.replace("PUT", "GET")), stored.join());
});

await test("setup then finishes and locks", async () => {
  assert.equal((await owner.post("/v1/auth/setup/finish")).status, 200);
  const status = await statusFor(flow.visitor());
  assert.equal(status?.setupCompleted, true);
  assert.equal(status?.idServiceAvailable, false);
  assert.equal(status?.storageConfigured, true);
  const refused = await owner.post("/v1/auth/setup/storage", connection);
  assert.equal(refused.status, 403);
});

await flow.close();
idService.close();
objectStorage.close();
