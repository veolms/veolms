/**
 * docs/account-deletion.md says, for every column that can hold a person,
 * what deleting an account does with it. A new column that is not in the
 * list fails here, so it cannot be forgotten.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { sql, type Kysely } from "kysely";

import { createDatabase } from "@veolms/database";
import { FLOW_DATABASE_URL } from "./setup/flow-env.ts";
import * as closing from "../../../../packages/database/migrations/20261230150000-account-closing.ts";

const database = createDatabase(FLOW_DATABASE_URL);
test.after(() => database.destroy());

test("every column that can hold a person is in docs/account-deletion.md", async () => {
  const { rows } = await sql<{ name: string }>`
    select t.relname || '.' || c.attname as name
    from pg_class t
    join pg_attribute c on c.attrelid = t.oid
      and c.attnum > 0 and not c.attisdropped
    where t.relnamespace = 'public'::regnamespace and t.relkind in ('r', 'p')
      and (
        exists (
          select 1 from pg_constraint k
          where k.contype = 'f' and k.confrelid = 'users'::regclass
            and k.conrelid = t.oid and c.attnum = any(k.conkey))
        or c.atttypid in ('json'::regtype, 'jsonb'::regtype)
        or c.attname ~ '(user|actor|owner|author|staff|learner|member|requester|sender|creator|reporter|person|mention|visitor)'
        or c.attname ~ '(email|phone|username|display_name|profile_name|recipient|destination|identifier|ip_address|_ip$|user_agent|gstin)'
        or c.attname ~ '_by$'
      )
  `.execute(database);
  const found = new Set(rows.map((row) => row.name));
  assert.ok(found.size > 200);

  const document = await readFile(
    new URL("../../../../docs/account-deletion.md", import.meta.url),
    "utf8",
  );
  const listed = new Set(
    [...document.matchAll(/`([a-z0-9_]+\.[a-z0-9_]+)`/gu)].map(
      (match) => match[1]!,
    ),
  );
  assert.deepEqual(
    [...found].filter((name) => !listed.has(name)).sort(),
    [],
    "Decide what deleting an account does with these, do it in account-deletion.repository.ts, and add them to docs/account-deletion.md.",
  );
});

test("the database change can be taken back and made again", async () => {
  const old = database as unknown as Kysely<unknown>;
  const state = async () => {
    const { rows } = await sql<{ tables: number; permissions: number }>`
      select
        (select count(*)::int from information_schema.tables
          where table_name in ('account_deactivations', 'account_deletion_files')) as tables,
        (select count(*)::int from role_permissions rp
          join permissions p on p.id = rp.permission_id
          join roles r on r.id = rp.role_id
          where p.permission_key in ('student.deactivate', 'student.delete')
            and r.name = 'admin') as permissions
    `.execute(database);
    return rows[0];
  };
  assert.deepEqual(await state(), { tables: 2, permissions: 2 });
  await closing.down(old);
  assert.deepEqual(await state(), { tables: 0, permissions: 0 });
  await closing.up(old);
  await closing.up(old);
  assert.deepEqual(await state(), { tables: 2, permissions: 2 });
});
