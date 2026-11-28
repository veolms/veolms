import assert from "node:assert/strict";
import { test } from "node:test";

import { createCspReportLog, parseCspReports } from "./csp-reports.ts";

await test("reads a report-uri report and drops the query", () => {
  const body = JSON.stringify({
    "csp-report": {
      "document-uri": "https://procodrr.com/learn/abc/lecture-1?token=secret",
      "effective-directive": "connect-src",
      "violated-directive": "connect-src 'self'",
      "blocked-uri": "https://evil.example/collect?session=secret",
      "source-file": "https://procodrr.com/assets/app.js",
      "line-number": 12,
      disposition: "report",
    },
  });
  assert.deepEqual(parseCspReports(body), [
    {
      directive: "connect-src",
      blocked: "https://evil.example/collect",
      page: "/learn/abc/lecture-1",
      source: "https://procodrr.com/assets/app.js:12",
      disposition: "report",
    },
  ]);
});

await test("reads Reporting API reports and skips other types", () => {
  const body = [
    {
      type: "csp-violation",
      body: {
        documentURL: "https://procodrr.com/chat",
        effectiveDirective: "img-src",
        blockedURL: "inline",
      },
    },
    { type: "deprecation", body: { id: "x" } },
  ];
  assert.deepEqual(parseCspReports(body), [
    { directive: "img-src", blocked: "inline", page: "/chat" },
  ]);
});

await test("ignores bodies that are not reports", () => {
  assert.deepEqual(parseCspReports("not json"), []);
  assert.deepEqual(parseCspReports({ hello: 1 }), []);
  assert.deepEqual(parseCspReports(null), []);
});

await test("logs a repeated violation once per window", () => {
  const logged: unknown[] = [];
  const record = createCspReportLog((v) => logged.push(v), { windowMs: 1000 });
  const violation = { directive: "script-src", blocked: "inline", page: "/" };
  assert.equal(record(violation, 0), true);
  assert.equal(record(violation, 10), false);
  assert.equal(record(violation, 20), false);
  assert.equal(record(violation, 2000), true);
  assert.equal(logged.length, 2);
  assert.deepEqual(logged[1], { ...violation, repeats: 2 });
});
