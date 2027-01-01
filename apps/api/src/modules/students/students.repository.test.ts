import assert from "node:assert/strict";
import { test } from "node:test";
import type { Database } from "@veolms/database";
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
} from "kysely";
import {
  countTotalStudents,
  listStudentsPaginated,
} from "./students.repository.ts";

const queries: CompiledQuery[] = [];
const db = new Kysely<Database>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (kysely) => new PostgresIntrospector(kysely),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  },
  log: (event) => {
    queries.push(event.query);
  },
});

const id = "25b71988-6e1e-4ed9-b239-85299bd46d84";
const creatorId = "11111111-1111-4111-8111-111111111111";

/** The list and the count queries for one search. */
async function run(search: string, creator?: string) {
  queries.length = 0;
  await listStudentsPaginated(db, { limit: 10, search, creatorId: creator });
  await countTotalStudents(db, { search, creatorId: creator });
  assert.equal(queries.length, 2);
  return queries.map((query) => ({
    sql: query.sql.replace(/\s+/g, " "),
    parameters: query.parameters,
  }));
}

await test("a full UUID matches only the user's id", async () => {
  for (const search of [id, `  ${id}  `, id.toUpperCase()]) {
    for (const { sql, parameters } of await run(search)) {
      assert.match(sql, /"u"\."id" = \$\d+/);
      assert.doesNotMatch(sql, /ilike/);
      assert.ok(parameters.includes(search.trim()));
      assert.match(sql, /"u"\."id" in \(select "ur"\."user_id"/);
    }
  }
});

await test("a UUID search keeps the creator scope", async () => {
  for (const { sql, parameters } of await run(id, creatorId)) {
    assert.match(sql, /"u"\."id" in \(select "ur"\."user_id"/);
    assert.match(sql, /c_owned\.creator_id = \$\d+/);
    assert.ok(parameters.includes(creatorId));
  }
});

await test("other text, including part of a UUID, stays a text search", async () => {
  for (const search of ["aarav", id.slice(0, 13)]) {
    for (const { sql, parameters } of await run(search)) {
      assert.match(sql, /"u"\."display_name" ilike \$\d+/);
      assert.doesNotMatch(sql, /"u"\."id" = /);
      assert.ok(parameters.includes(`%${search}%`));
    }
  }
});
