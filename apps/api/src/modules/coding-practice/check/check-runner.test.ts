import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadServerConfig } from "@veolms/config";
import type { CheckInput } from "@veolms/code-checker";
import { CheckUnavailableError } from "./check-runner.ts";
import { inProcessRunner } from "./in-process-runner.ts";
import { createLambdaRunner } from "./lambda-runner.ts";
import { trustRunner } from "./trust-runner.ts";

const fixture = (name: string) =>
  (
    JSON.parse(
      readFileSync(
        new URL(
          `../../../../../../packages/code-checker/src/test/fixtures/${name}.json`,
          import.meta.url,
        ),
        "utf8",
      ),
    ) as { input: CheckInput }
  ).input;

test("the in-process runner passes the solution and fails the starter of a function lab", async () => {
  const good = await inProcessRunner.check(fixture("01-correct-solution"), []);
  assert.equal(good.passedCount, 3);
  assert.deepEqual(good.failedTestIds, []);
  const bad = await inProcessRunner.check(fixture("02-starter-fails"), []);
  assert.equal(bad.passedCount, 0);
  assert.equal(bad.totalCount, 3);
  assert.deepEqual(bad.failedTestIds, ["t1", "t2", "t3"]);
});

test("the trust runner returns the client's results", async () => {
  const client = [
    { id: "t1", passed: true },
    { id: "t2", passed: false },
  ];
  const run = await trustRunner.check(fixture("01-correct-solution"), client);
  assert.deepEqual(run.results, client);
  assert.equal(run.passedCount, 1);
  assert.deepEqual(run.failedTestIds, ["t2"]);
  assert.equal(run.nodeVersion, "client");
});

test("the lambda runner turns a function error into CheckUnavailableError", async () => {
  const runner = createLambdaRunner(
    { send: async () => ({ FunctionError: "Unhandled" }) } as never,
    "fn",
  );
  await assert.rejects(
    runner.check(fixture("01-correct-solution"), []),
    CheckUnavailableError,
  );
});

test("the lambda runner maps a report to results in suite order", async () => {
  const report = {
    results: [{ id: "t1", name: "a", hidden: false, passed: true, ms: 5 }],
    durationMs: 5,
  };
  const runner = createLambdaRunner(
    {
      send: async () => ({ Payload: Buffer.from(JSON.stringify(report)) }),
    } as never,
    "fn",
  );
  const run = await runner.check(fixture("01-correct-solution"), []);
  assert.deepEqual(run.failedTestIds, ["t2", "t3"]);
  assert.equal(run.results[1]?.message, "Not run.");
});

test("config defaults to trust in production and in-process elsewhere", () => {
  const secrets = {
    SESSION_SECRET: "a_real_session_secret_of_at_least_32_chars",
    MFA_ENCRYPTION_KEY: "a_real_mfa_encryption_key_at_least_32_chars",
    SETUP_TOKEN: "a_real_setup_token_of_at_least_32_chars_long",
    CDN_SIGNING_SECRET: "a_real_cdn_signing_secret_at_least_32_chars",
    RAZORPAY_KEY_ID: "rzp_test_key",
    RAZORPAY_KEY_SECRET: "rzp_test_secret",
    RAZORPAY_WEBHOOK_SECRET: "rzp_test_webhook_secret",
  };
  const warn = console.warn;
  const warnings: string[] = [];
  console.warn = (m: string) => void warnings.push(String(m));
  try {
    assert.equal(
      loadServerConfig({ NODE_ENV: "production", ...secrets })
        .CODE_CHECK_RUNNER,
      "trust",
    );
  } finally {
    console.warn = warn;
  }
  assert.ok(warnings.some((w) => w.includes("CODE_CHECK_RUNNER=lambda")));
  assert.equal(
    loadServerConfig({ NODE_ENV: "development" }).CODE_CHECK_RUNNER,
    "in-process",
  );
  assert.equal(
    loadServerConfig({
      NODE_ENV: "development",
      DEPLOYMENT: "production",
      ...secrets,
    }).CODE_CHECK_RUNNER,
    "trust",
  );
  // A deployed test site is not a local computer: learner code must not run in
  // the API process.
  const quiet = console.warn;
  console.warn = () => {};
  try {
    assert.equal(
      loadServerConfig({
        NODE_ENV: "development",
        DEPLOYMENT: "test",
        ...secrets,
      }).CODE_CHECK_RUNNER,
      "trust",
    );
    assert.equal(
      loadServerConfig({
        NODE_ENV: "development",
        DEPLOYMENT: "test",
        CODE_CHECK_RUNNER: "in-process",
        ...secrets,
      }).CODE_CHECK_RUNNER,
      "in-process",
    );
  } finally {
    console.warn = quiet;
  }
  assert.throws(
    () =>
      loadServerConfig({
        NODE_ENV: "development",
        CODE_CHECK_RUNNER: "lambda",
      }),
    /CODE_CHECK_LAMBDA_NAME/,
  );
});
