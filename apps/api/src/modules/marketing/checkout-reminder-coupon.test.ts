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
  issueReminderCoupon,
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

void test("a retried send reuses the coupon it already made", async () => {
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

void test("a code collision is retried with a new code", async () => {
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

void test("three clashes in a row give up without a coupon", async () => {
  const { db } = scripted((query) =>
    /^insert into "coupons"/u.test(query.sql) ? clash : { rows: [] },
  );
  assert.equal(
    await ensureReminderCoupon(db as never, ROW, SETTINGS, NOW),
    null,
  );
});

void test("a row taken over before the coupon is saved throws, so the coupon is undone", async () => {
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

void test("a code is REMIND- and eight Crockford characters", () => {
  const codes = new Set(
    Array.from({ length: 50 }, () => newReminderCouponCode()),
  );
  assert.equal(codes.size, 50);
  for (const code of codes) {
    assert.match(code, /^REMIND-[0-9A-HJKMNP-TV-Z]{8}$/u);
  }
});

/** A logger that keeps what was logged. */
function recordingLog() {
  const lines: unknown[] = [];
  const log = {
    warn: (fields: unknown) => lines.push(fields),
    error: (fields: unknown) => lines.push(fields),
    info() {},
    debug() {},
  };
  return { log: log as never, lines };
}

void test("a row taken over while its coupon is made is lease_lost: the email must not go", async () => {
  const { db } = scripted((query) => {
    if (/^insert into "coupons"/u.test(query.sql)) {
      return { rows: [{ id: query.parameters[0] }] };
    }
    if (/^update "marketing_email_recipients"/u.test(query.sql)) {
      return { numAffectedRows: 0n };
    }
    return { rows: [] };
  });
  const { log, lines } = recordingLog();
  assert.deepEqual(await issueReminderCoupon(db, ROW, SETTINGS, NOW, log), {
    kind: "lease_lost",
  });
  assert.equal(lines.length, 0, "not reported as a coupon failure");
});

void test("a coupon made is issued; no free code is none", async () => {
  const { db } = scripted((query) => {
    if (/^insert into "coupons"/u.test(query.sql)) {
      return { rows: [{ id: query.parameters[0] }] };
    }
    if (/^update "marketing_email_recipients"/u.test(query.sql)) {
      return { numAffectedRows: 1n };
    }
    return { rows: [] };
  });
  const { log } = recordingLog();
  const issued = await issueReminderCoupon(db, ROW, SETTINGS, NOW, log);
  assert.equal(issued.kind, "issued");

  const { db: full } = scripted((query) =>
    /^insert into "coupons"/u.test(query.sql) ? clash : { rows: [] },
  );
  assert.deepEqual(await issueReminderCoupon(full, ROW, SETTINGS, NOW, log), {
    kind: "none",
  });
});

void test("a database error is logged by its code and rule only, never the coupon code", async () => {
  const failure = Object.assign(
    new Error("violates check constraint coupons_discount_valid"),
    {
      code: "23514",
      constraint: "coupons_discount_valid",
      detail: "Failing row contains (REMIND-SECRET12, ...).",
    },
  );
  const { db } = scripted((query) =>
    /^insert into "coupons"/u.test(query.sql) ? failure : { rows: [] },
  );
  const { log, lines } = recordingLog();
  assert.deepEqual(await issueReminderCoupon(db, ROW, SETTINGS, NOW, log), {
    kind: "none",
  });
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0], {
    event: "marketing.coupon_failed",
    recipientId: ROW.id,
    code: "23514",
    constraint: "coupons_discount_valid",
  });
  assert.ok(!JSON.stringify(lines).includes("REMIND-"));
});
