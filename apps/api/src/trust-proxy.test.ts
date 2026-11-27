import assert from "node:assert/strict";
import { test } from "node:test";
import { createVeoLMSApi } from "@veolms/api-core";

import { config } from "./config.ts";

// Per-address rate limits, the sign-in code caps and "is this HTTPS" all
// read the client from the proxy's headers. Fastify 5.12 stopped accepting
// a hop count for trustProxy and trusts nobody when given one: with
// TRUST_PROXY=1 (what production has) every visitor would have become the
// proxy. These pin what each TRUST_PROXY form does.

async function seenAs(
  trustProxy: boolean | number | string,
  remoteAddress: string,
) {
  const app = await createVeoLMSApi({
    database: {} as never,
    logger: false,
    config: { ...config, TRUST_PROXY: trustProxy as never },
    modulesDir: "",
  });
  app.get("/probe", async (request) => ({
    ip: request.ip,
    protocol: request.protocol,
  }));
  try {
    const response = await app.inject({
      url: "/probe",
      remoteAddress,
      headers: {
        "x-forwarded-for": "203.0.113.7",
        "x-forwarded-proto": "https",
      },
    });
    return response.json().data as { ip: string; protocol: string };
  } finally {
    await app.close();
  }
}

await test("TRUST_PROXY=1 still takes the client from the proxy (as before the upgrade)", async () => {
  assert.deepEqual(await seenAs(1, "10.60.0.3"), {
    ip: "203.0.113.7",
    protocol: "https",
  });
});

await test("an address list believes only those proxies", async () => {
  const setting = "127.0.0.1,10.60.0.2,10.60.0.3";
  assert.deepEqual(await seenAs(setting, "10.60.0.3"), {
    ip: "203.0.113.7",
    protocol: "https",
  });
  // Someone else connecting straight to the API port is not believed.
  assert.deepEqual(await seenAs(setting, "198.51.100.9"), {
    ip: "198.51.100.9",
    protocol: "http",
  });
});

await test("false believes nobody", async () => {
  assert.deepEqual(await seenAs(false, "10.60.0.3"), {
    ip: "10.60.0.3",
    protocol: "http",
  });
});
