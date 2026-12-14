import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type QueryResult,
} from "kysely";
import type { Database } from "@veolms/database";

import { recordAuthEvent } from "./auth-audit.ts";
import { hashToken } from "./auth.utils.ts";

function createCapturingDatabase() {
  const inserts: CompiledQuery[] = [];

  class FakeConnection implements DatabaseConnection {
    async executeQuery<R>(query: CompiledQuery): Promise<QueryResult<R>> {
      inserts.push(query);
      return { rows: [] };
    }

    async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
      // not needed
    }
  }

  class FakeDriver extends DummyDriver {
    override async acquireConnection(): Promise<DatabaseConnection> {
      return new FakeConnection();
    }
  }

  const database = new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new FakeDriver(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });

  return { database, inserts };
}

test("an auth event stores a hashed address, never the raw one", async () => {
  const { database, inserts } = createCapturingDatabase();

  await recordAuthEvent(database, {
    event: "link.created",
    actorUserId: "11111111-1111-4111-8111-111111111111",
    subjectUserId: "11111111-1111-4111-8111-111111111111",
    method: "google",
    ip: "203.0.113.7",
  });

  assert.equal(inserts.length, 1);
  const [insert] = inserts;
  assert.ok(insert);
  assert.match(insert.sql.toLowerCase(), /insert into "auth_audit_events"/);
  assert.ok(insert.parameters.includes(hashToken("203.0.113.7")));
  assert.ok(!insert.parameters.includes("203.0.113.7"));
});

test("an auth event without an address stores no hash", async () => {
  const { database, inserts } = createCapturingDatabase();

  await recordAuthEvent(database, { event: "link.removed" });

  const [insert] = inserts;
  assert.ok(insert);
  assert.ok(!insert.parameters.some((value) => value === ""));
  assert.equal(
    insert.parameters.filter((value) => typeof value === "string").length,
    1,
    "only the event name is a string",
  );
});
