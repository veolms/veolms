import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createDatabase,
  MAX_COUNTED_TEXTS,
  MAX_PREPARED_NAMES,
  PREPARE_AFTER_USES,
  PREPARE_WINDOW_MS,
  PreparedStatementClient,
  preparedStatementsEnabled,
  returnsAllColumns,
  StatementNames,
} from "@veolms/database";
import { sql } from "kysely";
import pg from "pg";

/** The name given on the use that reaches the threshold, if any. */
function use(
  names: StatementNames,
  text: string,
  times = PREPARE_AFTER_USES,
  inTransaction = false,
) {
  let name: string | undefined;
  for (let n = 0; n < times; n++) name = names.nameFor(text, inTransaction);
  return name;
}

await test("a text is named once it is run often enough", () => {
  const names = new StatementNames(() => 0);
  assert.equal(use(names, "select $1", PREPARE_AFTER_USES - 1), undefined);
  const name = names.nameFor("select $1", false);
  assert.ok(name);
  assert.equal(names.nameFor("select $1", false), name);
  assert.notEqual(use(names, "select $1, $2"), name);
});

await test("uses are counted within one window only", () => {
  let now = 0;
  const names = new StatementNames(() => now);
  use(names, "select $1", PREPARE_AFTER_USES - 1);
  now = PREPARE_WINDOW_MS;
  assert.equal(names.nameFor("select $1", false), undefined);
  assert.ok(use(names, "select $1", PREPARE_AFTER_USES - 1));
});

await test("the counting is emptied before it grows past its limit", () => {
  const names = new StatementNames(() => 0);
  use(names, "select $1", PREPARE_AFTER_USES - 1);
  for (let n = 1; n < MAX_COUNTED_TEXTS; n++) use(names, `one-off ${n}`, 1);
  // Full, but nothing new yet: the count is still there.
  assert.ok(names.nameFor("select $1", false));

  use(names, "select $2", PREPARE_AFTER_USES - 1);
  for (let n = 0; n <= MAX_COUNTED_TEXTS; n++) use(names, `other ${n}`, 1);
  assert.equal(names.nameFor("select $2", false), undefined);
});

await test("only so many names are ever given, retired ones included", () => {
  const names = new StatementNames(() => 0);
  for (let n = 0; n < MAX_PREPARED_NAMES; n++)
    assert.ok(use(names, `q${n} $1`));
  names.retire("q0 $1");
  assert.equal(use(names, "one more $1"), undefined);
  assert.equal(names.nameFor("q0 $1", false), undefined);
  assert.ok(names.nameFor("q1 $1", false));
});

await test("statements that return all columns are told apart", () => {
  for (const text of [
    'select * from "users" where "id" = $1',
    'select "users".* from "users"',
    'select "id", "roles".* from "users"',
    'select distinct on ("id") * from "users"',
    'insert into "users" ("id") values ($1) returning *',
    'update "users" set "a" = $1 returning "users".*',
    "with a as (select * from b) select id from a",
    "select u.* from users u",
  ]) {
    assert.equal(returnsAllColumns(text), true, text);
  }
  for (const text of [
    'select count(*) as "count" from "users"',
    "select count( * ) from users where price * $1 > 0",
    'select "id" from "users" where "id" = $1',
    'insert into "users" ("id") values ($1) returning "id"',
  ]) {
    assert.equal(returnsAllColumns(text), false, text);
  }
});

await test("inside a transaction a text returning all columns is never named", () => {
  const names = new StatementNames(() => 0);
  const all = 'select * from "a" where "id" = $1';
  assert.equal(use(names, all, PREPARE_AFTER_USES * 2, true), undefined);
  assert.ok(use(names, all));
  // Even once it has a name.
  assert.equal(names.nameFor(all, true), undefined);
  assert.ok(use(names, 'select "id" from "a" where "id" = $1', 10, true));
});

await test("DATABASE_PREPARED_STATEMENTS=false is the only way to switch off", () => {
  assert.equal(preparedStatementsEnabled({}), true);
  assert.equal(
    preparedStatementsEnabled({ DATABASE_PREPARED_STATEMENTS: "0" }),
    true,
  );
  assert.equal(
    preparedStatementsEnabled({ DATABASE_PREPARED_STATEMENTS: "false" }),
    false,
  );
});

/**
 * The connection class with node-postgres's own query replaced: `answer` gets
 * what would have been sent.
 */
async function withFakeServer(
  answer: (args: unknown[]) => unknown,
  work: (client: pg.Client, sent: unknown[][]) => Promise<void>,
  status = "I",
) {
  const original = pg.Client.prototype.query;
  const sent: unknown[][] = [];
  pg.Client.prototype.query = function (...args: unknown[]) {
    sent.push(args);
    return answer(args);
  } as typeof original;
  try {
    const client = new PreparedStatementClient();
    Object.assign(client, { readyForQuery: true, _txStatus: status });
    await work(client, sent);
  } finally {
    pg.Client.prototype.query = original;
  }
}

const named = (args: unknown[]) =>
  typeof args[0] === "object" && args[0] !== null && "name" in args[0];

const staleStatement = () =>
  Object.assign(new Error("cached plan must not change result type"), {
    code: "0A000",
  });

await test("only `query(text, values)` is named; every other shape is passed on", async () => {
  await withFakeServer(
    () => Promise.resolve({ rows: [] }),
    async (client, sent) => {
      const callback = () => {};
      const shapes: unknown[][] = [
        ["select 'shapes'"],
        ["select 'shapes'", []],
        ["select $1::text", ["a"], callback],
        [{ text: "select $1::text", values: ["a"] }],
      ];
      for (const shape of shapes) {
        for (let n = 0; n < PREPARE_AFTER_USES; n++) {
          await (client.query as (...args: unknown[]) => unknown)(...shape);
          assert.deepEqual(sent.at(-1), shape);
        }
      }
    },
  );
});

await test("a stale statement is run again without a name, once, outside a transaction", async () => {
  const text = "select 'stale' where $1";
  await withFakeServer(
    (args) =>
      named(args)
        ? Promise.reject(staleStatement())
        : Promise.resolve({ rows: [] }),
    async (client, sent) => {
      for (let n = 0; n < PREPARE_AFTER_USES; n++) {
        await client.query(text, [true]);
      }
      assert.equal(sent.length, PREPARE_AFTER_USES + 1);
      assert.deepEqual(sent.at(-1), [text, [true]]);
      await client.query(text, [true]);
      assert.deepEqual(sent.at(-1), [text, [true]]);
    },
  );
});

await test("inside a transaction a stale statement fails once, then stays unnamed", async () => {
  const text = "select 'stale in a transaction' where $1";
  const error = staleStatement();
  await withFakeServer(
    (args) => (named(args) ? Promise.reject(error) : Promise.resolve({})),
    async (client, sent) => {
      for (let n = 1; n < PREPARE_AFTER_USES; n++) {
        await client.query(text, [true]);
      }
      await assert.rejects(client.query(text, [true]), (got) => got === error);
      assert.equal(sent.length, PREPARE_AFTER_USES);
      await client.query(text, [true]);
      assert.deepEqual(sent.at(-1), [text, [true]]);
    },
    "T",
  );
});

await test("any other error is passed on as it is, and nothing is run again", async () => {
  const text = "select 'other error' where $1";
  const error = Object.assign(new Error("duplicate key"), { code: "23505" });
  await withFakeServer(
    (args) => (named(args) ? Promise.reject(error) : Promise.resolve({})),
    async (client, sent) => {
      for (let n = 1; n < PREPARE_AFTER_USES; n++) {
        await client.query(text, [true]);
      }
      for (let n = 0; n < 2; n++) {
        await assert.rejects(
          client.query(text, [true]),
          (got) => got === error,
        );
      }
      assert.equal(sent.length, PREPARE_AFTER_USES + 1);
      assert.ok(named(sent.at(-1)!));
    },
  );
});

/**
 * Against a real database (local: the compose Postgres). Skipped unless
 * PREPARED_STATEMENTS_TEST_DATABASE_URL is set, so the suite needs no
 * database.
 */
const databaseUrl = process.env.PREPARED_STATEMENTS_TEST_DATABASE_URL;

/** One connection, so every statement is seen by the same Postgres session. */
async function withTable(
  work: (
    database: ReturnType<typeof createDatabase>,
    table: string,
  ) => Promise<void>,
) {
  const table = `prepared_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const database = createDatabase(databaseUrl!, { max: 1, readUrl: "" });
  try {
    await sql`create sequence ${sql.raw(`${table}_seq`)}`.execute(database);
    await sql`create table ${sql.table(table)} (
      id int primary key,
      attempt bigint not null default nextval(${sql.lit(`${table}_seq`)})
    )`.execute(database);
    await work(database, table);
  } finally {
    await sql`drop table if exists ${sql.table(table)}`.execute(database);
    await sql`drop sequence if exists ${sql.raw(`${table}_seq`)}`.execute(
      database,
    );
    await database.destroy();
  }
}

type Database = ReturnType<typeof createDatabase>;

/** How many statements this session holds whose text mentions `table`. */
async function preparedCount(database: Database, table: string) {
  const { rows } = await sql<{ count: string }>`
    select count(*)::text as count from pg_prepared_statements
    where statement like ${sql.lit(`%${table}%`)}
  `.execute(database);
  return Number(rows[0]!.count);
}

async function often<T>(run: () => Promise<T>) {
  let result = await run();
  for (let n = 1; n <= PREPARE_AFTER_USES; n++) result = await run();
  return result;
}

const skip = { skip: !databaseUrl };

await test(
  "an often-run text is prepared on the connection",
  skip,
  async () => {
    await withTable(async (database, table) => {
      const select = () =>
        sql`select id from ${sql.table(table)} where id = ${1}`.execute(
          database,
        );
      await select();
      assert.equal(await preparedCount(database, table), 0);
      await often(select);
      assert.equal(await preparedCount(database, table), 1);
    });
  },
);

await test(
  "a column added by a migration appears in a named select *",
  skip,
  async () => {
    await withTable(async (database, table) => {
      await sql`insert into ${sql.table(table)} (id) values (1)`.execute(
        database,
      );
      const select = () =>
        sql<
          Record<string, unknown>
        >`select * from ${sql.table(table)} where id = ${1}`.execute(database);
      await often(select);
      assert.equal(await preparedCount(database, table), 1);

      await sql`alter table ${sql.table(table)} add column added text default 'new'`.execute(
        database,
      );
      assert.equal((await select()).rows[0]!.added, "new");
      assert.equal((await often(select)).rows[0]!.added, "new");
    });
  },
);

await test(
  "the same select * inside a transaction is not broken by it",
  skip,
  async () => {
    await withTable(async (database, table) => {
      await sql`insert into ${sql.table(table)} (id) values (1)`.execute(
        database,
      );
      const select = (on: Database) =>
        sql<
          Record<string, unknown>
        >`select * from ${sql.table(table)} where id = ${1}`.execute(on);
      await often(() => select(database));
      await sql`alter table ${sql.table(table)} add column added text default 'new'`.execute(
        database,
      );
      await database.transaction().execute(async (trx) => {
        assert.equal((await select(trx)).rows[0]!.added, "new");
      });
    });
  },
);

await test(
  "a changed column type fails one transaction at most",
  skip,
  async () => {
    await withTable(async (database, table) => {
      await sql`insert into ${sql.table(table)} (id) values (1)`.execute(
        database,
      );
      const run = () =>
        database
          .transaction()
          .execute((trx) =>
            sql`select id from ${sql.table(table)} where id = ${1}`.execute(
              trx,
            ),
          );
      await often(run);
      await sql`alter table ${sql.table(table)} alter column id type bigint`.execute(
        database,
      );
      await assert.rejects(run(), { code: "0A000" });
      assert.equal((await run()).rows.length, 1);
    });
  },
);

await test(
  "a statement the connection no longer has is run again",
  skip,
  async () => {
    await withTable(async (database, table) => {
      const select = () =>
        sql`select id from ${sql.table(table)} where id = ${1}`.execute(
          database,
        );
      await often(select);
      await sql`deallocate all`.execute(database);
      assert.equal((await select()).rows.length, 0);
    });
  },
);

await test("a value pg cannot send does not spoil the text", skip, async () => {
  await withTable(async (database, table) => {
    const select = (value: unknown) =>
      sql`select id from ${sql.table(table)} where id::text = ${value}`.execute(
        database,
      );
    await often(() => select("1"));
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    await assert.rejects(select(circular), TypeError);
    assert.equal((await select("1")).rows.length, 0);
  });
});

await test(
  "a unique violation reaches the caller once and is not run again",
  skip,
  async () => {
    await withTable(async (database, table) => {
      const insert = async (id: number) => {
        const { rows } = await sql<{ attempt: number }>`
        insert into ${sql.table(table)} (id) values (${id}) returning attempt
      `.execute(database);
        return rows[0]!.attempt;
      };
      for (let id = 1; id <= PREPARE_AFTER_USES; id++) await insert(id);
      const before = await insert(100);
      await assert.rejects(insert(1), { code: "23505" });
      // The failed insert took one number from the sequence, not two.
      assert.equal(await insert(101), before + 2);
      assert.equal(await preparedCount(database, table), 1);
    });
  },
);
