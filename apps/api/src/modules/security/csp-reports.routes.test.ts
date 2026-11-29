import assert from "node:assert/strict";
import { test } from "node:test";
import { createVeoLMSApi } from "@veolms/api-core";

import { config } from "../../config.ts";
import cspReportsRoutes from "./csp-reports.routes.ts";

async function makeApp() {
  const app = await createVeoLMSApi({
    database: {} as never,
    logger: false,
    config,
    modulesDir: "",
  });
  await app.register(cspReportsRoutes, { prefix: "/v1" } as never);
  return app;
}

const report = JSON.stringify({
  "csp-report": {
    "document-uri": "https://procodrr.com/",
    "effective-directive": "script-src-elem",
    "blocked-uri": "https://cdn.example.net/x.js",
  },
});

await test("browser reports in both formats are accepted with 204", async () => {
  const app = await makeApp();
  try {
    for (const contentType of [
      "application/csp-report",
      "application/reports+json",
    ]) {
      const response = await app.inject({
        method: "POST",
        url: "/v1/security/csp-reports",
        headers: { "content-type": contentType },
        payload: report,
      });
      assert.equal(response.statusCode, 204, contentType);
    }
  } finally {
    await app.close();
  }
});

await test("a flood from one address gets 429 with Retry-After", async () => {
  const app = await makeApp();
  try {
    let last;
    for (let i = 0; i < 31; i += 1) {
      last = await app.inject({
        method: "POST",
        url: "/v1/security/csp-reports",
        headers: { "content-type": "application/csp-report" },
        payload: report,
      });
    }
    assert.equal(last?.statusCode, 429);
    assert.ok(Number(last?.headers["retry-after"]) > 0);
  } finally {
    await app.close();
  }
});
