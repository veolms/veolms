import assert from "node:assert/strict";
import { test } from "node:test";

import { isVisitReportTrusted } from "./links.visit-key.ts";

const KEY = "a-visit-key-of-at-least-32-characters-long";

await test("with a key, only a report carrying that key is trusted", () => {
  assert.equal(isVisitReportTrusted(KEY, KEY), true);
  assert.equal(isVisitReportTrusted(undefined, KEY), false);
  assert.equal(isVisitReportTrusted("", KEY), false);
  assert.equal(isVisitReportTrusted(`${KEY}x`, KEY), false);
  assert.equal(isVisitReportTrusted(KEY.toUpperCase(), KEY), false);
  // A header sent twice arrives as a list: not a key.
  assert.equal(isVisitReportTrusted([KEY, KEY], KEY), false);
});

await test("with no key configured every report is trusted, as before", () => {
  assert.equal(isVisitReportTrusted(undefined, undefined), true);
  assert.equal(isVisitReportTrusted("anything", undefined), true);
});
