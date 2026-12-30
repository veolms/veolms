import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionEnd, isLive, mayConnect } from "./connection-rules.ts";

const DAY = 24 * 3_600_000;
const now = new Date("2026-12-24T10:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY);
const row = (over: Partial<Parameters<typeof isLive>[0]> = {}) => ({
  created_at: daysAgo(1),
  last_used_at: daysAgo(0),
  last_mfa_at: daysAgo(1),
  revoked_at: null,
  ...over,
});

await test("a connection ends 90 days after its last passkey or code check, even when used today", () => {
  assert.deepEqual(
    connectionEnd(row({ last_mfa_at: daysAgo(90) })),
    new Date(now),
  );
  assert.equal(isLive(row({ last_mfa_at: daysAgo(89) }), now), true);
  assert.equal(isLive(row({ last_mfa_at: daysAgo(90) }), now), false);
});

await test("a connection not used for 90 days is over, one never used counts from when it was made", () => {
  const recentCheck = { last_mfa_at: daysAgo(0) };
  assert.equal(
    isLive(row({ ...recentCheck, last_used_at: daysAgo(91) }), now),
    false,
  );
  assert.equal(
    isLive(row({ ...recentCheck, last_used_at: daysAgo(89) }), now),
    true,
  );
  const never = { ...recentCheck, last_used_at: null };
  assert.equal(isLive(row({ ...never, created_at: daysAgo(91) }), now), false);
  assert.equal(isLive(row({ ...never, created_at: daysAgo(1) }), now), true);
});

await test("a revoked connection is over", () => {
  assert.equal(isLive(row({ revoked_at: now }), now), false);
});

await test("only real staff with a passkey or code set up may connect", () => {
  const may = (
    roles: string[],
    over: { isTaAccount?: boolean; hasMfaFactor?: boolean } = {},
  ) => mayConnect({ roles, isTaAccount: false, hasMfaFactor: true, ...over });
  assert.equal(may(["student"]), "not_staff");
  assert.equal(may([]), "not_staff");
  assert.equal(may(["student", "TA"]), "not_staff");
  assert.equal(may(["TA", "instructor"], { isTaAccount: true }), "not_staff");
  assert.equal(may(["instructor"], { hasMfaFactor: false }), "needs_mfa");
  assert.equal(may(["instructor"]), "ok");
  assert.equal(may(["student", "Content editor"]), "ok");
});
