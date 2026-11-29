import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MemoryCounter,
  createSharedRateLimitStore,
  rateLimitNamespace,
} from "@veolms/api-core";

function incr(
  store: { incr: (...args: never[]) => void },
  key: string,
  window = 60_000,
) {
  return new Promise<{ current: number; ttl: number }>((resolve, reject) => {
    (
      store.incr as (
        key: string,
        cb: (e: Error | null, r: { current: number; ttl: number }) => void,
        window: number,
      ) => void
    )(
      key,
      (error, result) => (error ? reject(error) : resolve(result)),
      window,
    );
  });
}

await test("each route's counts are filed under its method and address", () => {
  assert.equal(
    rateLimitNamespace({
      routeInfo: { method: "POST", url: "/v1/auth/login" },
    }),
    "POST /v1/auth/login",
  );
  assert.equal(rateLimitNamespace({ routeInfo: {} }), "global");
});

await test("the memory counter starts again when the window ends", () => {
  const counter = new MemoryCounter();
  assert.deepEqual(counter.incr("a", 1000, 0), { current: 1, ttl: 1000 });
  assert.deepEqual(counter.incr("a", 1000, 400), { current: 2, ttl: 600 });
  assert.deepEqual(counter.incr("a", 1000, 1000), { current: 1, ttl: 1000 });
});

await test("without a database the store counts in memory and says so once", async () => {
  const fallbacks: unknown[] = [];
  const Store = createSharedRateLimitStore({
    database: {} as never,
    onFallback: (error) => fallbacks.push(error),
  });
  const login = new Store({}).child({
    routeInfo: { method: "POST", url: "/v1/auth/login" },
  } as never);
  const otp = new Store({}).child({
    routeInfo: { method: "POST", url: "/v1/auth/otp/send" },
  } as never);
  assert.equal((await incr(login, "1.2.3.4")).current, 1);
  assert.equal((await incr(login, "1.2.3.4")).current, 2);
  // Another route keeps its own count for the same client.
  assert.equal((await incr(otp, "1.2.3.4")).current, 1);
  assert.equal(fallbacks.length, 1);
});
