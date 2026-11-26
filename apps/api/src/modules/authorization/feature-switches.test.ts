import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { setFeatureSwitchProvider } from "@veolms/config";
import type { DatabaseExecutor } from "@veolms/database";

import { isFeatureOn } from "./permission-cache.ts";

afterEach(() => setFeatureSwitchProvider(null));

/** A database the provider's answer must never reach. */
const untouched = new Proxy(
  {},
  {
    get(_target, key) {
      if (key === "isTransaction") return false;
      throw new Error(`the features table was read (${String(key)})`);
    },
  },
) as DatabaseExecutor;

void test("the site's own switch answers first, on or off", async () => {
  setFeatureSwitchProvider((key) => (key === "quizzes" ? false : true));
  assert.equal(await isFeatureOn(untouched, "quizzes"), false);
  assert.equal(await isFeatureOn(untouched, "certificates"), true);
});

void test("an undefined answer falls back to the features table", async () => {
  setFeatureSwitchProvider(() => undefined);
  await assert.rejects(
    isFeatureOn(untouched, "quizzes"),
    /the features table was read/u,
  );
});
