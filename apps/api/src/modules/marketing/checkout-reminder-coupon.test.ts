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
  type DatabaseConnection,
  type QueryResult,
} from "kysely";

import {
  ensureReminderCoupon,
  newReminderCouponCode,
} from "./checkout-reminder-coupon.ts";

const NOW = new Date("2026-12-15T10:00:00Z");
const LEASE = new Date("2026-12-15T10:05:00Z");
const ROW = {
  id: "11111111-1111-4111-8111-111111111111",
  coupon_id: null as string | null,
  course_id: "22222222-2222-4222-8222-222222222222",
  lease: LEASE,
};
const SETTINGS = { percentOff: 20, expiresHours: 48 };

/** A database that answers from a script and keeps the statements it saw. */
function scripted(
  answer: (query: CompiledQuery) => Partial<QueryResult<unknown>> | Error,
) {
  const seen: CompiledQuery[] = [];
  const connection: DatabaseConnection = {
    async executeQuery(query) {
      seen.push(query);
      const result = answer(query);
      if (result instanceof Error) throw result;
      return { rows: [], ...result } as QueryResult<never>;
    },
    // eslint-disable-next-line require-yield
    async *streamQuery() {
      throw new Error("not used");
    },
  };
  const driver = new (class extends DummyDriver {
    override async acquireConnection() {
      return connection;
    }
  })();
  const db = new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (kysely) => new PostgresIntrospector(kysely),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
  return { db, seen };
}

const clash = Object.assign(new Error("duplicate key"), {
  code: "23505",
  constraint: "coupons_code_key",
});

test("a retried send reuses the coupon it already made", async () => {
  const { db, seen } = scripted((query) =>
    /from "coupons"/u.test(query.sql)
      ? {
          rows: [
            {
              code: "REMIND-ABCD1234",
              discount_value: "20",
              expires_at: new Date("2026-12-17T10:00:00Z"),
            },
          ],
        }
      : { rows: [] },
  );
  const coupon = await ensureReminderCoupon(
    db as never,
    { ...ROW, coupon_id: "33333333-3333-4333-8333-333333333333" },
    SETTINGS,
    NOW,
  );
  assert.deepEqual(coupon, {
    code: "REMIND-ABCD1234",
    percentOff: 20,
    expiresAt: new Date("2026-12-17T10:00:00Z"),
  });
  assert.equal(
    seen.some((query) => /insert/iu.test(query.sql)),
    false,
    "nothing new was made",
  );
});

test("a code collision is retried with a new code", async () => {
  let inserts = 0;
  const { db, seen } = scripted((query) => {
    if (/^insert into "coupons"/u.test(query.sql)) {
      inserts += 1;
      if (inserts === 1) return clash;
      return { rows: [{ id: query.parameters[0] }] };
    }
    if (/^update "marketing_email_recipients"/u.test(query.sql)) {
      return { numAffectedRows: 1n };
    }
    return { rows: [] };
  });
  const coupon = await ensureReminderCoupon(db as never, ROW, SETTINGS, NOW);
  assert.ok(coupon);
  assert.match(coupon.code, /^REMIND-[0-9A-HJKMNP-TV-Z]{8}$/u);
  assert.equal(coupon.percentOff, 20);
  assert.equal(coupon.expiresAt.toISOString(), "2026-12-17T10:00:00.000Z");
  assert.equal(inserts, 2);
  const codes = seen
    .filter((query) => /^insert into "coupons"/u.test(query.sql))
    .map((query) => query.parameters[1]);
  assert.notEqual(codes[0], codes[1], "the second try used a new code");
  assert.ok(
    seen.some((query) => /rollback to savepoint/u.test(query.sql)),
    "the clash was undone on its own",
  );
});

test("three clashes in a row give up without a coupon", async () => {
  const { db } = scripted((query) =>
    /^insert into "coupons"/u.test(query.sql) ? clash : { rows: [] },
  );
  assert.equal(
    await ensureReminderCoupon(db as never, ROW, SETTINGS, NOW),
    null,
  );
});

test("a row taken over before the coupon is saved throws, so the coupon is undone", async () => {
  const { db } = scripted((query) => {
    if (/^insert into "coupons"/u.test(query.sql)) {
      return { rows: [{ id: query.parameters[0] }] };
    }
    if (/^update "marketing_email_recipients"/u.test(query.sql)) {
      return { numAffectedRows: 0n };
    }
    return { rows: [] };
  });
  await assert.rejects(
    ensureReminderCoupon(db as never, ROW, SETTINGS, NOW),
    /taken over/u,
  );
});

test("a code is REMIND- and eight Crockford characters", () => {
  const codes = new Set(
    Array.from({ length: 50 }, () => newReminderCouponCode()),
  );
  assert.equal(codes.size, 50);
  for (const code of codes) {
    assert.match(code, /^REMIND-[0-9A-HJKMNP-TV-Z]{8}$/u);
  }
});
