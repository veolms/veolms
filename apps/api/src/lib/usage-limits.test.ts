import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { setUsageLimitsProvider, type UsageRequest } from "@veolms/config";

import { assertUsageAllowed } from "./usage-limits.ts";

afterEach(() => setUsageLimitsProvider(null));

void test("with no provider every action is allowed", async () => {
  await assertUsageAllowed("storage_bytes", 10 ** 12);
});

void test("a provider is asked for the kind and amount, and its refusal is a 403 with its message", async () => {
  const asked: UsageRequest[] = [];
  setUsageLimitsProvider((request) => {
    asked.push(request);
    return request.amount > 5
      ? { allowed: false, message: "Your plan allows 5 team members." }
      : { allowed: true };
  });
  await assertUsageAllowed("team_seats", 2);
  await assert.rejects(
    assertUsageAllowed("team_seats", 6),
    (error: unknown) => {
      const failure = error as {
        statusCode: number;
        code: string;
        message: string;
      };
      assert.equal(failure.statusCode, 403);
      assert.equal(failure.code, "USAGE_LIMIT_REACHED");
      assert.equal(failure.message, "Your plan allows 5 team members.");
      return true;
    },
  );
  assert.deepEqual(asked, [
    { kind: "team_seats", amount: 2 },
    { kind: "team_seats", amount: 6 },
  ]);
});
