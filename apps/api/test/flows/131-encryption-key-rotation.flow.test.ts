/**
 * Changing MFA_ENCRYPTION_KEY (docs/operations.md): the rotation command
 * re-encrypts every value kept under the key. A column it misses stays under
 * the old key and is lost the moment the API starts with the new one, so the
 * columns are found in the database, not listed here: one added later fails
 * this file until it is saved below and in the command's COLUMNS.
 * On a database of its own: the command rewrites every encrypted value there is.
 */
import { FLOW_DATABASE_URL, assertFlowDatabaseName } from "./setup/flow-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { sql } from "kysely";

import { rebuildTestDatabase } from "./setup/flow-database.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

const url = new URL(FLOW_DATABASE_URL);
url.pathname = `${url.pathname}_key_rotation`;
const databaseName = assertFlowDatabaseName(url.toString());
await rebuildTestDatabase(url.toString());
// Before the API's config is read: this file's API and the command use it.
process.env.DATABASE_URL = url.toString();

const { signedInAdmin, startFlowApp } = await import("./setup/flow-app.ts");
const { config } = await import("../../src/config.ts");
const { decryptSecret, encryptSecret } =
  await import("../../src/lib/secret-crypto.ts");
const totp = await import("../../src/modules/auth/shared/auth.utils.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const OLD_KEY = config.MFA_ENCRYPTION_KEY;
const NEW_KEY = "flow_test_rotated_encryption_key_at_least_32_chars";
const COMMAND = fileURLToPath(
  new URL("../../src/cli/rotate-encryption-key.ts", import.meta.url),
);

/** Runs the command as an operator does, with the API on the old key. */
async function rotate(from: string, to: string, ...flags: string[]) {
  return await new Promise<{ code: number | null; output: string }>(
    (resolve) => {
      const child = execFile(
        process.execPath,
        [COMMAND, ...flags],
        {
          env: {
            ...process.env,
            OLD_MFA_ENCRYPTION_KEY: from,
            NEW_MFA_ENCRYPTION_KEY: to,
          },
        },
        (_error, stdout, stderr) =>
          resolve({ code: child.exitCode, output: stdout + stderr }),
      );
    },
  );
}

/** Every saved value, by "table.column", in a steady order. */
type Stored = Map<string, string[]>;

async function storedValues(): Promise<Stored> {
  const columns = await sql<{ table: string; column: string }>`
    select c.table_name as "table", c.column_name as "column"
    from information_schema.columns c
    join information_schema.tables t using (table_schema, table_name)
    where c.table_schema = 'public'
      and t.table_type = 'BASE TABLE'
      and c.column_name ~ '(encrypted|cipher)'
    order by 1, 2
  `.execute(flow.database);
  const stored: Stored = new Map();
  for (const { table, column } of columns.rows) {
    const rows = await sql<{ value: string }>`
      select ${sql.ref(column)} as value
      from ${sql.table(table)}
      where ${sql.ref(column)} is not null
      order by 1
    `.execute(flow.database);
    stored.set(
      `${table}.${column}`,
      rows.rows.map((row) => row.value),
    );
  }
  return stored;
}

/** What the API reads from a value with its key, or null when it cannot. */
function read(value: string): string | null {
  try {
    return value.startsWith("v1:")
      ? totp.decryptSecret(value, config.MFA_ENCRYPTION_KEY)
      : decryptSecret(value);
  } catch {
    return null;
  }
}

function readAll(stored: Stored) {
  return Object.fromEntries(
    [...stored].map(([column, values]) => [column, values.map(read).sort()]),
  );
}

// One value at least in every encrypted column. The AI keys are saved as an
// admin saves them; Anthropic's is also kept in ai_settings.
for (const provider of ["anthropic", "openai", "gemini", "xai"]) {
  const saved = await admin.put(`/v1/platform/ai-providers/${provider}`, {
    apiKey: `sk-${provider}-flow-rotation-key-0000`,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
}
await flow.database
  .insertInto("user_totp_credentials")
  .values({
    id: crypto.randomUUID(),
    user_id: FLOW_ADMIN.id,
    secret_encrypted: totp.encryptSecret("JBSWY3DPEHPK3PXP", OLD_KEY),
  })
  .execute();
await flow.database
  .insertInto("creator_payment_configs")
  .values({
    id: crypto.randomUUID(),
    creator_id: FLOW_ADMIN.id,
    provider: "razorpay",
    encrypted_key_id: encryptSecret("rzp_test_rotation"),
    encrypted_key_secret: encryptSecret("rotation-key-secret"),
    encrypted_webhook_secret: encryptSecret("rotation-webhook-secret"),
  })
  .execute();
// One row, whose id is `true`.
await flow.database
  .insertInto("self_host_storage_settings")
  .values({
    provider: "s3",
    region: "auto",
    bucket: "rotation",
    access_key_id: "rotation",
    secret_access_key_encrypted: encryptSecret("rotation-storage-secret"),
  })
  .execute();
await flow.database
  .insertInto("outgoing_webhook_endpoints")
  .values({
    name: "Rotated",
    host: "hooks.example",
    event_types: ["user.registered"],
    address_encrypted: encryptSecret("https://hooks.example/rotation"),
    secret_encrypted: encryptSecret("whsec_rotation_new"),
    previous_secret_encrypted: encryptSecret("whsec_rotation_old"),
  })
  .execute();
const workshopId = crypto.randomUUID();
await flow.database
  .insertInto("workshops")
  .values({
    id: workshopId,
    slug: "key-rotation",
    title: "Key rotation",
    host_user_id: FLOW_ADMIN.id,
    created_by: FLOW_ADMIN.id,
    resources: "[]",
  })
  .execute();
await flow.database
  .insertInto("workshop_sessions")
  .values({
    id: crypto.randomUUID(),
    workshop_id: workshopId,
    starts_at: new Date("2030-01-01T10:00:00Z"),
    ends_at: new Date("2030-01-01T11:00:00Z"),
    time_zone: "Asia/Kolkata",
    join_url_encrypted: encryptSecret("https://meet.example/rotation"),
  })
  .execute();

await test("changing the encryption key keeps every saved secret readable, AI keys included", async () => {
  const before = await storedValues();
  const secrets = readAll(before);
  for (const [column, values] of Object.entries(secrets)) {
    assert.ok(values.length > 0, `${column}: save a value above`);
    assert.ok(!values.includes(null), `${column} is readable to begin with`);
  }
  assert.deepEqual(secrets["ai_provider_keys.api_key_encrypted"], [
    "sk-anthropic-flow-rotation-key-0000",
    "sk-gemini-flow-rotation-key-0000",
    "sk-openai-flow-rotation-key-0000",
    "sk-xai-flow-rotation-key-0000",
  ]);

  const dryRun = await rotate(OLD_KEY, NEW_KEY, "--dry-run");
  assert.equal(dryRun.code, 0, dryRun.output);
  assert.deepEqual(await storedValues(), before, "a dry run writes nothing");

  const rotated = await rotate(OLD_KEY, NEW_KEY, "--yes");
  assert.equal(rotated.code, 0, rotated.output);
  // Nothing is left under the old key: a value still read with it would be
  // lost once the API starts with the new one.
  for (const [column, values] of Object.entries(readAll(await storedValues())))
    assert.deepEqual(
      values.filter((value) => value !== null),
      [],
      `${column} was not re-encrypted: add it to COLUMNS`,
    );

  // Back to the key this API runs with: every secret reads as it was saved.
  const back = await rotate(NEW_KEY, OLD_KEY, "--yes");
  assert.equal(back.code, 0, back.output);
  assert.deepEqual(readAll(await storedValues()), secrets);
});

await test("an AI key that cannot be read stops the change before anything is written", async () => {
  await flow.database
    .updateTable("ai_provider_keys")
    .set({ api_key_encrypted: "not:a:secret" })
    .where("provider", "=", "xai")
    .execute();
  const before = await storedValues();

  const refused = await rotate(OLD_KEY, NEW_KEY, "--yes");
  assert.equal(refused.code, 1, refused.output);
  assert.match(
    refused.output,
    /ai_provider_keys\.api_key_encrypted row xai/u,
    "the row that stopped it is named",
  );
  assert.ok(!refused.output.includes("flow-rotation-key"), "no secret shown");
  assert.deepEqual(await storedValues(), before);
});

await flow.close();

const maintenanceUrl = new URL(FLOW_DATABASE_URL);
maintenanceUrl.pathname = "/postgres";
const maintenance = new pg.Client({
  connectionString: maintenanceUrl.toString(),
});
await maintenance.connect();
await maintenance.query(
  `drop database if exists "${databaseName}" with (force)`,
);
await maintenance.end();
