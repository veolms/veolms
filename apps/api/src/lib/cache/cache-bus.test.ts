import assert from "node:assert/strict";
import { Readable } from "node:stream";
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
  waitForCacheBroadcasts,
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

  const publisher = {
    attempts: 0,
    failing: false,
    /** Publishes wait for this. */
    held: undefined as Promise<void> | undefined,
    /** What each attempt that got through carried. */
    sent: [] as string[][],
  };
  class Driver extends DummyDriver {
    override async acquireConnection() {
      return {
        async executeQuery<R>(query: { parameters: readonly unknown[] }) {
          publisher.attempts += 1;
          await publisher.held;
          if (publisher.failing) throw new Error("database hiccup");
          publisher.sent.push(
            decodeInvalidation(String(query.parameters[1]))?.t ?? [],
          );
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

await test("a publish that fails is tried again after 1, 5 and then every 15 s, for 5 minutes", async (t) => {
  let now = Math.ceil(performance.now());
  t.mock.method(performance, "now", () => now);
  const { publisher, errors, pass } = fakeBus(t);
  const wait = async (ms: number) => {
    now += ms;
    await pass(ms);
  };
  await pass();
  publisher.failing = true;
  invalidateCache([cacheTags.site]);
  await pass();
  for (const [attempts, pause] of [
    [1, 1_000],
    [2, 5_000],
    [3, 15_000],
    [4, 15_000],
  ] as const) {
    await wait(pause - 1);
    assert.equal(publisher.attempts, attempts);
    await wait(1);
    assert.equal(publisher.attempts, attempts + 1);
  }
  assert.equal(errors.length, 0, "not given up yet");
  for (let i = 0; i < 20; i += 1) await wait(15_000);
  assert.equal(errors.length, 1);
  const attempts = publisher.attempts;
  await wait(60_000);
  assert.equal(publisher.attempts, attempts, "nothing left to try");
});

await test("what waits to be published goes out as one", async (t) => {
  const { publisher, errors, pass } = fakeBus(t);
  await pass();
  publisher.failing = true;
  invalidateCache([cacheTags.site]);
  invalidateCache([cacheTags.rbac]);
  invalidateCache([cacheTags.site]);
  await pass();
  publisher.failing = false;
  await pass(1_000);
  assert.deepEqual(publisher.sent, [[cacheTags.site, cacheTags.rbac]]);
  await pass(60_000);
  assert.equal(publisher.attempts, 4);
  assert.equal(errors.length, 0);
});

await test("a stopping bus publishes what waits once more", async (t) => {
  const { bus, publisher, errors, pass } = fakeBus(t);
  await pass();
  publisher.failing = true;
  invalidateCache([cacheTags.site]);
  await pass();
  publisher.failing = false;
  await bus.stop();
  assert.deepEqual(publisher.sent, [[cacheTags.site]]);
  assert.equal(errors.length, 0);
});

await test("a stopping bus that cannot publish says what is lost, within 2 s", async (t) => {
  const { bus, publisher, errors, pass } = fakeBus(t);
  await pass();
  publisher.failing = true;
  invalidateCache([cacheTags.site]);
  await pass();
  let release!: () => void;
  publisher.held = new Promise((resolve) => (release = resolve));
  let stopped = false;
  void bus.stop().then(() => (stopped = true));
  await pass(1_999);
  assert.equal(stopped, false);
  await pass(1);
  assert.equal(stopped, true);
  assert.equal(errors.length, 1);
  await pass(60_000);
  assert.equal(publisher.attempts, 2);
  release();
  await pass();
});

await test("a write is answered once the others were told, and no later than 500 ms", async (t) => {
  const { publisher, pass } = fakeBus(t);
  await pass();
  const answer = (method: string, payload: unknown = "body") => {
    const result = { sent: false };
    void waitForCacheBroadcasts({ method }, {}, payload).then(
      () => (result.sent = true),
    );
    return result;
  };

  let release!: () => void;
  publisher.held = new Promise((resolve) => (release = resolve));
  invalidateCache([cacheTags.site]);
  const write = answer("POST");
  const read = answer("GET");
  const stream = answer("POST", Readable.from([]));
  await pass();
  assert.deepEqual([write.sent, read.sent, stream.sent], [false, true, true]);
  release();
  await pass();
  assert.equal(write.sent, true);

  publisher.held = new Promise((resolve) => (release = resolve));
  invalidateCache([cacheTags.site]);
  const slow = answer("PATCH");
  await pass(499);
  assert.equal(slow.sent, false);
  await pass(1);
  assert.equal(slow.sent, true);
  release();
  await pass();
});

await test("an answer does not wait for a publish that will be tried again", async (t) => {
  const { publisher, pass } = fakeBus(t);
  await pass();
  publisher.failing = true;
  invalidateCache([cacheTags.site]);
  await pass();
  let sent = false;
  void waitForCacheBroadcasts({ method: "POST" }, {}, "body").then(
    () => (sent = true),
  );
  await pass();
  assert.equal(sent, true);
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
