import assert from "node:assert/strict";
import { test } from "node:test";
import { createVeoLMSApi } from "@veolms/api-core";

import { config } from "../../config.ts";
import bootStallsRoutes from "./boot-stalls.routes.ts";

async function makeApp() {
  const app = await createVeoLMSApi({
    database: {} as never,
    logger: false,
    config,
    modulesDir: "",
  });
  await app.register(bootStallsRoutes, { prefix: "/v1" } as never);
  return app;
}

const report = JSON.stringify({
  path: "/",
  waitedMs: 6012,
  retry: false,
  readyState: "complete",
  routerManifest: false,
  routeModules: false,
  worker: "activated",
  files: 247,
  missing: ["/assets/academy-layout-AbCd1234.js"],
  slowest: ["/assets/entry.client-AbCd1234.js 300/301/0/320/412"],
  connection: "4g",
  ua: "Mozilla/5.0 (Linux; Android 17) Chrome/158",
});

await test("a beacon's text/plain report is accepted with 204", async () => {
  const app = await makeApp();
  try {
    const response = await app.inject({
      method: "POST",
      url: "/v1/diagnostics/boot-stalls",
      headers: { "content-type": "text/plain;charset=UTF-8" },
      payload: report,
    });
    assert.equal(response.statusCode, 204);
  } finally {
    await app.close();
  }
});

await test("a text/plain report from another site is refused", async () => {
  const app = await makeApp();
  try {
    const response = await app.inject({
      method: "POST",
      url: "/v1/diagnostics/boot-stalls",
      headers: {
        "content-type": "text/plain;charset=UTF-8",
        origin: "https://elsewhere.example",
      },
      payload: report,
    });
    assert.equal(response.statusCode, 403);
  } finally {
    await app.close();
  }
});

await test("an oversized list is refused, not logged", async () => {
  const app = await makeApp();
  try {
    const response = await app.inject({
      method: "POST",
      url: "/v1/diagnostics/boot-stalls",
      headers: { "content-type": "text/plain;charset=UTF-8" },
      payload: JSON.stringify({
        missing: Array.from({ length: 31 }, (_, i) => `/assets/f${i}.js`),
      }),
    });
    assert.equal(response.statusCode, 400);
  } finally {
    await app.close();
  }
});

await test("a flood from one address gets 429", async () => {
  const app = await makeApp();
  try {
    let last;
    for (let i = 0; i < 11; i += 1) {
      last = await app.inject({
        method: "POST",
        url: "/v1/diagnostics/boot-stalls",
        headers: { "content-type": "text/plain;charset=UTF-8" },
        payload: report,
      });
    }
    assert.equal(last?.statusCode, 429);
  } finally {
    await app.close();
  }
});
