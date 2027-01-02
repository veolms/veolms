import assert from "node:assert/strict";
import {
  setImmediate as nextTurn,
  setTimeout as sleep,
} from "node:timers/promises";
import { test, type TestContext } from "node:test";

import {
  CACHE_INVALIDATION_CHANNEL,
  cacheTags,
  createCache,
  decodeInvalidation,
  encodeInvalidation,
  invalidateCache,
  publishCacheInvalidation,
  startCacheBus,
} from "@veolms/api-core";
import { createDatabase } from "@veolms/database";
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  sql,
} from "kysely";
import pg from "pg";

await test("tags are split across payloads that fit NOTIFY's limit, and read back", () => {
  const tags = Array.from({ length: 400 }, (_, index) =>
    cacheTags.course(
      `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    ),
  );
  const payloads = encodeInvalidation("origin", tags);
  assert.ok(payloads.length > 1);
  for (const payload of payloads) {
    assert.ok(Buffer.byteLength(payload) < 8000);
  }
  const decoded = payloads.flatMap(
    (payload) => decodeInvalidation(payload)?.t ?? [],
  );
  assert.deepEqual(decoded, tags);
  assert.equal(decodeInvalidation(payloads[0])?.o, "origin");
});

await test("a payload that is not an invalidation is ignored", () => {
  for (const payload of [
    undefined,
    "",
    "not json",
    '{"v":2,"o":"x","t":[]}',
    '{"v":1,"o":"x","t":[1]}',
  ]) {
    assert.equal(decodeInvalidation(payload), null);
  }
});

/**
 * The bus without a database: the listening connection answers as told, and
 * publishing fails while `failing` is set. Only `setTimeout` is mocked.
 */
function fakeBus(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const connection = { checks: 0, dead: false };
  t.mock.method(pg.Client.prototype, "connect", async () => {});
  t.mock.method(pg.Client.prototype, "end", async () => {});
  t.mock.method(pg.Client.prototype, "query", async (query: string) => {
    if (query !== "select 1") return;
    connection.checks += 1;
    if (connection.dead) await new Promise(() => {});
  });

  const publisher = { attempts: 0, failing: false };
  class Driver extends DummyDriver {
    override async acquireConnection() {
      return {
        async executeQuery<R>() {
          publisher.attempts += 1;
          if (publisher.failing) throw new Error("database hiccup");
          return { rows: [] as R[] };
        },
        async *streamQuery() {},
      };
    }
  }
  const database = new Kysely<unknown>({
    dialect: {
      createDriver: () => new Driver(),
      createAdapter: () => new PostgresAdapter(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });

  const errors: string[] = [];
  const bus = startCacheBus({
    connectionString: "postgres://unused",
    database,
    logger: {
      info() {},
      warn() {},
      error: (_object, message) => errors.push(message),
    },
  });
  t.after(() => bus.stop());

  /** Lets `ms` pass, then whatever it started run. */
  const pass = async (ms = 0) => {
    t.mock.timers.tick(ms);
    await nextTurn();
  };
  return { bus, connection, publisher, errors, pass };
}

await test("a connection that stops answering is given up within 15 s, then replaced", async (t) => {
  let now = Math.ceil(performance.now()); // whole: ages come out exact
  t.mock.method(performance, "now", () => now);
  const { bus, connection, pass } = fakeBus(t);
  const cache = createCache<string>({ name: "test.bus-dead", ttlMs: 300_000 });
  t.after(() => cache.dispose());
  await pass();
  assert.equal(bus.isListening(), true);

  await pass(10_000);
  await pass(10_000);
  assert.equal(connection.checks, 2);
  assert.equal(bus.isListening(), true);

  await cache.fetch("key", async () => "value");
  now += 60_000;
  assert.ok(cache.get("key"), "served past 30 s while listening");

  connection.dead = true;
  await pass(10_000);
  await pass(4_999);
  assert.equal(bus.isListening(), true);
  assert.equal(connection.checks, 3, "never two checks at once");
  await pass(1);
  assert.equal(bus.isListening(), false);
  assert.equal(cache.get("key"), undefined, "the 30 s limit is back");

  connection.dead = false;
  await cache.fetch("key", async () => "value");
  await pass(1_000);
  assert.equal(bus.isListening(), true);
  assert.equal(cache.get("key"), undefined, "cleared on reconnect");
  await pass(10_000);
  assert.equal(connection.checks, 4, "one check per connection");

  await bus.stop();
  await pass(60_000);
  assert.equal(connection.checks, 4);
});

await test("a publish that fails is tried again after 1, 5 and 15 s, then given up", async (t) => {
  const { publisher, errors, pass } = fakeBus(t);
  await pass();
  publisher.failing = true;
  invalidateCache([cacheTags.site]);
  await pass();
  for (const [attempts, pause] of [
    [1, 1_000],
    [2, 5_000],
    [3, 15_000],
  ] as const) {
    await pass(pause - 1);
    assert.equal(publisher.attempts, attempts);
    await pass(1);
    assert.equal(publisher.attempts, attempts + 1);
  }
  assert.equal(errors.length, 1);
  await pass(60_000);
  assert.equal(publisher.attempts, 4);

  // One that gets through on the second try is not reported.
  invalidateCache([cacheTags.site]);
  await pass();
  publisher.failing = false;
  await pass(1_000);
  await pass(60_000);
  assert.equal(publisher.attempts, 6);
  assert.equal(errors.length, 1);
});

await test("stopping the bus ends the retries and reports what was not published", async (t) => {
  const { bus, publisher, errors, pass } = fakeBus(t);
  await pass();
  publisher.failing = true;
  invalidateCache([cacheTags.site]);
  await pass();
  await bus.stop();
  assert.equal(errors.length, 1);
  await pass(60_000);
  assert.equal(publisher.attempts, 1);
});

/**
 * Against a real database (local: the compose Postgres). Skipped unless
 * CACHE_BUS_TEST_DATABASE_URL is set, so the suite needs no database.
 */
const databaseUrl = process.env.CACHE_BUS_TEST_DATABASE_URL;
const quietLogger = { info() {}, warn() {}, error() {} };

async function until(condition: () => boolean, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await sleep(20);
  }
}

await test(
  "another process's change clears this process's entries; ours reach the others",
  { skip: !databaseUrl },
  async () => {
    const database = createDatabase(databaseUrl!, { max: 2 });
    const watcher = new pg.Client({ connectionString: databaseUrl });
    const cache = createCache<string>({ name: "test.bus", ttlMs: 60_000 });
    const course = cacheTags.course("00000000-0000-4000-8000-000000000001");
    const bus = startCacheBus({
      connectionString: databaseUrl!,
      database,
      logger: quietLogger,
    });
    try {
      await until(() => bus.isListening());

      // Another process (the CLI, another API process) publishes.
      await cache.fetch("key", async () => "value", { tags: [course] });
      await publishCacheInvalidation(database, [course], "another-process");
      await until(() => cache.get("key") === undefined);

      // This process's own change goes out to the others.
      const received: string[] = [];
      await watcher.connect();
      watcher.on("notification", (message) =>
        received.push(message.payload ?? ""),
      );
      await watcher.query(`LISTEN ${CACHE_INVALIDATION_CHANNEL}`);
      invalidateCache([cacheTags.site]);
      await until(() => received.length > 0);
      assert.deepEqual(decodeInvalidation(received[0])?.t, [cacheTags.site]);
    } finally {
      await bus.stop();
      await watcher.end().catch(() => {});
      cache.dispose();
      await database.destroy();
    }
  },
);

await test(
  "after losing its connection the bus reconnects and clears what it may have missed",
  { skip: !databaseUrl },
  async (t) => {
    let now = Math.ceil(performance.now()); // whole: ages come out exact
    t.mock.method(performance, "now", () => now);
    const database = createDatabase(databaseUrl!, { max: 2 });
    const cache = createCache<string>({
      name: "test.bus-reconnect",
      ttlMs: 300_000,
    });
    const bus = startCacheBus({
      connectionString: databaseUrl!,
      database,
      logger: quietLogger,
    });
    try {
      await until(() => bus.isListening());
      await cache.fetch("key", async () => "value");
      now += 60_000;
      assert.ok(cache.get("key"), "served past 30 s while listening");

      await sql`
      select pg_terminate_backend(pid) from pg_stat_activity
      where application_name = 'veolms-cache-bus' and pid <> pg_backend_pid()
    `.execute(database);
      await until(() => !bus.isListening());
      assert.equal(cache.get("key"), undefined, "the 30 s limit is back");
      await cache.fetch("key", async () => "value");
      await until(() => bus.isListening(), 10_000);
      assert.equal(cache.get("key"), undefined);
    } finally {
      await bus.stop();
      cache.dispose();
      await database.destroy();
    }
  },
);
