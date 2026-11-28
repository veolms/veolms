import assert from "node:assert/strict";
import { test } from "node:test";
import { createVeoLMSApi } from "@veolms/api-core";

import { config } from "./config.ts";

/**
 * Production runs with NODE_ENV=development on purpose, so HSTS must follow
 * the request's protocol (X-Forwarded-Proto from the trusted proxy), not
 * NODE_ENV: the live API used to send none.
 */
async function headersFor(forwardedProto?: string) {
  const app = await createVeoLMSApi({
    database: {} as never,
    logger: false,
    config: { ...config, NODE_ENV: "development", TRUST_PROXY: 1 },
    modulesDir: "",
  });
  app.get("/probe", async () => ({ ok: true }));
  try {
    const response = await app.inject({
      url: "/probe",
      headers: forwardedProto ? { "x-forwarded-proto": forwardedProto } : {},
    });
    return response.headers;
  } finally {
    await app.close();
  }
}

await test("HTTPS requests get HSTS whatever NODE_ENV says", async () => {
  const headers = await headersFor("https");
  assert.equal(headers["strict-transport-security"], "max-age=15552000");
  assert.equal(headers["x-content-type-options"], "nosniff");
});

await test("plain HTTP (local development) gets no HSTS", async () => {
  const headers = await headersFor();
  assert.equal(headers["strict-transport-security"], undefined);
});
