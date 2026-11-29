import assert from "node:assert/strict";
import { test } from "node:test";
import { loadServerConfig } from "@veolms/config";

// A test site (DEPLOYMENT=test) runs as production does, NODE_ENV=production
// included, so a change can be tried under production's rules before it is
// released. It keeps two conveniences its testers need, which a production
// site refuses to start with; every other protection stays.

const secrets = {
  SESSION_SECRET: "a_real_session_secret_of_at_least_32_chars",
  MFA_ENCRYPTION_KEY: "a_real_mfa_encryption_key_at_least_32_chars",
  SETUP_TOKEN: "a_real_setup_token_of_at_least_32_chars_long",
  CDN_SIGNING_SECRET: "a_real_cdn_signing_secret_at_least_32_chars",
  RAZORPAY_KEY_ID: "rzp_test_key",
  RAZORPAY_KEY_SECRET: "rzp_test_secret",
  RAZORPAY_WEBHOOK_SECRET: "rzp_test_webhook_secret",
};
const production = { NODE_ENV: "production", ...secrets };
const testSite = { ...production, DEPLOYMENT: "test" };

/* eslint-disable no-console -- the warning under test is written to the console */
/** Runs `load` with console.warn captured, and returns what it warned. */
function warningsOf(load: () => unknown): string {
  const original = console.warn;
  const warnings: string[] = [];
  console.warn = (...parts: unknown[]) => {
    warnings.push(parts.join(" "));
  };
  try {
    load();
  } finally {
    console.warn = original;
  }
  return warnings.join("\n");
}

await test("a test site is a live deployment", () => {
  const config = loadServerConfig(testSite);
  assert.equal(config.PRODUCTION_DEPLOYMENT, true);
  assert.equal(config.TEST_SITE, true);
  assert.equal(loadServerConfig(production).TEST_SITE, false);
});

await test("a test site may keep the staff test login and skip the staff second step, and says so", () => {
  let config: ReturnType<typeof loadServerConfig> | undefined;
  const warned = warningsOf(() => {
    config = loadServerConfig({
      ...testSite,
      TEST_LOGIN_ACCOUNTS: "demo-admin@example.com:482913",
      TEST_LOGIN_STAFF_ALLOWED: "true",
      SKIP_ADMIN_MFA: "true",
    });
  });
  assert.equal(config?.TEST_LOGIN_STAFF_ALLOWED, true);
  assert.equal(config?.SKIP_ADMIN_MFA, true);
  assert.match(warned, /DEPLOYMENT=test/);
  assert.match(warned, /TEST_LOGIN_STAFF_ALLOWED/);
  assert.match(warned, /SKIP_ADMIN_MFA/);
});

await test("production still refuses both", () => {
  assert.throws(
    () => loadServerConfig({ ...production, TEST_LOGIN_STAFF_ALLOWED: "true" }),
    /TEST_LOGIN_STAFF_ALLOWED/,
  );
  assert.throws(
    () => loadServerConfig({ ...production, SKIP_ADMIN_MFA: "true" }),
    /SKIP_ADMIN_MFA/,
  );
  // DEPLOYMENT=production on a process that keeps NODE_ENV=development too.
  assert.throws(
    () =>
      loadServerConfig({
        ...secrets,
        NODE_ENV: "development",
        DEPLOYMENT: "production",
        TEST_LOGIN_STAFF_ALLOWED: "true",
      }),
    /TEST_LOGIN_STAFF_ALLOWED/,
  );
});

await test("a test site keeps every other production protection", () => {
  for (const [name, value] of [
    ["LOCAL_FIXED_OTP", "123456"],
    ["OAUTH_ALLOW_MOCK_CODES", "true"],
    ["LOCAL_ANY_COURSE_UNENROLL", "true"],
    ["PAYMENT_TEST_COUNTRY", "US"],
  ] as const) {
    assert.throws(
      () => loadServerConfig({ ...testSite, [name]: value }),
      new RegExp(name),
      name,
    );
  }
  // A placeholder secret.
  const { MFA_ENCRYPTION_KEY: _unset, ...withoutMfaKey } = testSite;
  assert.throws(() => loadServerConfig(withoutMfaKey), /MFA_ENCRYPTION_KEY/);
  // A missing payment credential.
  const { RAZORPAY_KEY_SECRET: _missing, ...withoutGateway } = testSite;
  assert.throws(() => loadServerConfig(withoutGateway), /RAZORPAY_KEY_SECRET/);
});
