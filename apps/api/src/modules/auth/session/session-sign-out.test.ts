import assert from "node:assert/strict";
import { test } from "node:test";
import type { Database } from "@veolms/database";
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from "kysely";

import { createSessionService } from "./session.service.ts";

/** Records what is run, in order; the statement matching `failOn` fails. */
function recordingDatabase(failOn?: RegExp) {
  const log: string[] = [];
  class Driver extends DummyDriver {
    override async acquireConnection() {
      return {
        async executeQuery<R>({ sql }: { sql: string }) {
          log.push(sql);
          if (failOn?.test(sql)) throw new Error("database hiccup");
          return { rows: [] as R[] };
        },
        async *streamQuery() {},
      };
    }
    override async beginTransaction() {
      log.push("begin");
    }
    override async commitTransaction() {
      log.push("commit");
    }
    override async rollbackTransaction() {
      log.push("rollback");
    }
  }
  const database = new Kysely<Database>({
    dialect: {
      createDriver: () => new Driver(),
      createAdapter: () => new PostgresAdapter(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
  return { database, log };
}

/** Where the first statement matching `pattern` was run. */
const at = (log: string[], pattern: RegExp) =>
  log.findIndex((entry) => pattern.test(entry));
const REVOKE = /update "sessions" set "revoked_at"/;

await test("signing the other devices out is one transaction, published with its commit", async () => {
  const { database, log } = recordingDatabase();
  await createSessionService({ database }).completeMfaEnrolment("u", "s");

  const begin = log.indexOf("begin");
  const turn = at(log, /pg_advisory_xact_lock/);
  const revoke = at(log, REVOKE);
  const publish = at(log, /pg_notify/);
  const commit = log.indexOf("commit");
  assert.ok(begin !== -1 && begin < turn && turn < revoke, "the turn first");
  assert.ok(revoke < publish && publish < commit);
});

await test("a step failing after the sessions were revoked takes the revocation back", async () => {
  // The connected AI apps end after the sessions.
  const first = recordingDatabase();
  await createSessionService({ database: first.database }).completeMfaEnrolment(
    "u",
    "s",
  );
  const after = first.log.slice(at(first.log, REVOKE) + 1);
  const later = after[at(after, /^(update|delete)/)]!;

  const { database, log } = recordingDatabase(
    new RegExp(later.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
  await assert.rejects(
    createSessionService({ database }).completeMfaEnrolment("u", "s"),
    /database hiccup/,
  );
  assert.ok(at(log, REVOKE) > log.indexOf("begin"));
  assert.equal(log.at(-1), "rollback");
  assert.equal(log.includes("commit"), false);
});
