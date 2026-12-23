/**
 * The local demo seed (`pnpm db:seed`) on a freshly migrated database. The
 * migrations themselves make some user rows (the chat assistant, the notices
 * sender), and the seed must still take such a database for a fresh one. It
 * must keep refusing a database with real users or another academy.
 *
 * Runs on a database of its own, next to the flow database: the flow
 * database already holds an academy and an administrator.
 */
import { FLOW_DATABASE_URL, assertFlowDatabaseName } from "./setup/flow-env.ts";
import { quoteDatabaseIdentifier } from "./setup/database-safety.ts";

import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import type { Kysely } from "kysely";
import { createDatabase, type Database } from "@veolms/database";

import {
  assertMigrationSuccess,
  createMigrator,
} from "../../../../packages/database/src/migrator.ts";
import { mayRunSeed } from "../../../../packages/database/src/seed/fresh-check.ts";

const SEED = {
  academyId: "5eed0000-0000-4000-a000-000000000001",
  adminId: "5eed0000-0000-4000-a000-000000000002",
};

const databaseUrl = new URL(FLOW_DATABASE_URL);
databaseUrl.pathname = `${databaseUrl.pathname}_seed_fresh`;
const databaseName = assertFlowDatabaseName(databaseUrl.toString());
const quotedDatabaseName = quoteDatabaseIdentifier(databaseName);
const maintenanceUrl = new URL(FLOW_DATABASE_URL);
maintenanceUrl.pathname = "/postgres";

async function maintenance(query: string): Promise<void> {
  const client = new pg.Client({ connectionString: maintenanceUrl.toString() });
  await client.connect();
  try {
    await client.query(query);
  } finally {
    await client.end();
  }
}

await maintenance(`drop database if exists ${quotedDatabaseName} with (force)`);
await maintenance(`create database ${quotedDatabaseName}`);
const database: Kysely<Database> = createDatabase(databaseUrl.toString(), {
  statementTimeoutMillis: 0,
  applicationName: "veolms-seed-fresh-check",
});

try {
  const migrations = await createMigrator(database).migrateToLatest();
  if (migrations.error) assertMigrationSuccess(migrations);

  await test("the seed takes a freshly migrated database for a fresh one", async () => {
    assert.equal(await mayRunSeed(database, SEED), true);
  });

  await test("the seed refuses a database with a real user", async () => {
    const userId = "5eed0000-0000-4000-a000-0000000000a1";
    await database
      .insertInto("users")
      .values({
        id: userId,
        email: "real.person@flow.test",
        username: "real_person_seed_check",
        display_name: "Real Person",
      })
      .execute();
    try {
      assert.equal(await mayRunSeed(database, SEED), false);
    } finally {
      await database.deleteFrom("users").where("id", "=", userId).execute();
    }
  });

  await test("the seed refuses a database with another academy", async () => {
    const academyId = "5eed0000-0000-4000-a000-0000000000a2";
    await database
      .insertInto("academy")
      .values({ id: academyId, name: "A Real Academy" })
      .execute();
    try {
      assert.equal(await mayRunSeed(database, SEED), false);
    } finally {
      await database
        .deleteFrom("academy")
        .where("id", "=", academyId)
        .execute();
    }
  });

  await test("the seed runs again on a database it seeded before", async () => {
    await database
      .insertInto("academy")
      .values({ id: SEED.academyId, name: "VeoLMS Demo Academy" })
      .execute();
    await database
      .insertInto("users")
      .values([
        {
          id: SEED.adminId,
          email: "admin.seed.check@flow.test",
          username: "seed_check_admin",
          display_name: "Demo Administrator",
        },
        {
          id: "5eed0000-0000-4000-a000-000000000003",
          email: "student.seed.check@flow.test",
          username: "seed_check_student",
          display_name: "Demo Student",
        },
      ])
      .execute();
    assert.equal(await mayRunSeed(database, SEED), true);
  });
} finally {
  await database.destroy();
  await maintenance(
    `drop database if exists ${quotedDatabaseName} with (force)`,
  );
}
