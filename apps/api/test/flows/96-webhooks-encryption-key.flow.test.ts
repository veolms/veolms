/**
 * Changing the encryption key (`encryption-key:rotate`) also changes what
 * webhooks keep encrypted. On a database of its own: the tool rewrites every
 * encrypted value there is.
 */
import { FLOW_DATABASE_URL, assertFlowDatabaseName } from "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { promisify } from "node:util";
import pg from "pg";
import { createDatabase } from "@veolms/database";

import {
  assertMigrationSuccess,
  createMigrator,
} from "../../../../packages/database/src/migrator.ts";

const { config } = await import("../../src/config.ts");
const { decryptSecret, encryptSecret } =
  await import("../../src/lib/secret-crypto.ts");

const url = new URL(FLOW_DATABASE_URL);
url.pathname = `${url.pathname}_webhook_key`;
const name = assertFlowDatabaseName(url.toString());

async function maintenance(query: string): Promise<void> {
  const target = new URL(FLOW_DATABASE_URL);
  target.pathname = "/postgres";
  const client = new pg.Client({ connectionString: target.toString() });
  await client.connect();
  try {
    await client.query(query);
  } finally {
    await client.end();
  }
}

await maintenance(`drop database if exists "${name}" with (force)`);
await maintenance(`create database "${name}"`);
const database = createDatabase(url.toString(), { statementTimeoutMillis: 0 });

test.after(async () => {
  await database.destroy();
  await maintenance(`drop database if exists "${name}" with (force)`);
});

test("the address and both secrets open with the new key only", async () => {
  const migrations = await createMigrator(database).migrateToLatest();
  if (migrations.error) assertMigrationSuccess(migrations);
  const plain = {
    address_encrypted: "https://hooks.example/abc",
    secret_encrypted: "whsec_new",
    previous_secret_encrypted: "whsec_old",
  };
  await database
    .insertInto("outgoing_webhook_endpoints")
    .values({
      name: "Rotated",
      host: "hooks.example",
      event_types: ["user.registered"],
      address_encrypted: encryptSecret(plain.address_encrypted),
      secret_encrypted: encryptSecret(plain.secret_encrypted),
      previous_secret_encrypted: encryptSecret(plain.previous_secret_encrypted),
    })
    .execute();

  const settings = config as { MFA_ENCRYPTION_KEY: string };
  const oldKey = settings.MFA_ENCRYPTION_KEY;
  const newKey = "another_flow_test_key_of_at_least_32_chars";
  await promisify(execFile)(
    process.execPath,
    [
      fileURLToPath(
        new URL("../../src/cli/rotate-encryption-key.ts", import.meta.url),
      ),
      "--yes",
    ],
    {
      env: {
        ...process.env,
        DATABASE_URL: url.toString(),
        OLD_MFA_ENCRYPTION_KEY: oldKey,
        NEW_MFA_ENCRYPTION_KEY: newKey,
      },
    },
  );

  const row = await database
    .selectFrom("outgoing_webhook_endpoints")
    .select(Object.keys(plain) as (keyof typeof plain)[])
    .executeTakeFirstOrThrow();
  assert.throws(() => decryptSecret(row.address_encrypted!));
  settings.MFA_ENCRYPTION_KEY = newKey;
  try {
    for (const [column, value] of Object.entries(plain)) {
      assert.equal(decryptSecret(row[column as keyof typeof plain]!), value);
    }
  } finally {
    settings.MFA_ENCRYPTION_KEY = oldKey;
  }
});
