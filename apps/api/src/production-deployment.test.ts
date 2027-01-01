import assert from "node:assert/strict";
import { test } from "node:test";
import { createCorsMatcher } from "@veolms/api-core";
import { loadServerConfig } from "@veolms/config";

// A live deployment may keep NODE_ENV=development on purpose. DEPLOYMENT=
// production turns on the protections that otherwise follow
// NODE_ENV=production, without changing anything else about the process.

const secrets = {
  SESSION_SECRET: "a_real_session_secret_of_at_least_32_chars",
  MFA_ENCRYPTION_KEY: "a_real_mfa_encryption_key_at_least_32_chars",
  SETUP_TOKEN: "a_real_setup_token_of_at_least_32_chars_long",
  CDN_SIGNING_SECRET: "a_real_cdn_signing_secret_at_least_32_chars",
};
const live = { NODE_ENV: "development", DEPLOYMENT: "production", ...secrets };

await test("unset, a development process is not a live deployment", () => {
  const config = loadServerConfig({ NODE_ENV: "development" });
  assert.equal(config.PRODUCTION_DEPLOYMENT, false);
});

await test("DEPLOYMENT=production is a live deployment that keeps NODE_ENV", () => {
  const config = loadServerConfig(live);
  assert.equal(config.PRODUCTION_DEPLOYMENT, true);
  assert.equal(config.NODE_ENV, "development");
});

await test("NODE_ENV=production implies it", () => {
  const config = loadServerConfig({
    NODE_ENV: "production",
    ...secrets,
    RAZORPAY_KEY_ID: "rzp_live_x",
    RAZORPAY_KEY_SECRET: "x",
    RAZORPAY_WEBHOOK_SECRET: "x",
  });
  assert.equal(config.PRODUCTION_DEPLOYMENT, true);
});

for (const [name, value] of [
  ["LOCAL_FIXED_OTP", "123456"],
  ["TEST_LOGIN_STAFF_ALLOWED", "true"],
  ["LOCAL_ANY_COURSE_UNENROLL", "true"],
  ["OAUTH_ALLOW_MOCK_CODES", "true"],
  ["SKIP_ADMIN_MFA", "true"],
  ["PAYMENT_TEST_COUNTRY", "US"],
] as const) {
  await test(`a live deployment refuses to start with ${name}`, () => {
    assert.throws(
      () => loadServerConfig({ ...live, [name]: value }),
      new RegExp(name, "u"),
    );
  });
}

await test("a live deployment refuses AI app connections without its public address", () => {
  assert.throws(
    () => loadServerConfig({ ...live, MCP_ENABLED: "true" }),
    /API_PUBLIC_URL/u,
  );
  const config = loadServerConfig({
    ...live,
    MCP_ENABLED: "true",
    API_PUBLIC_URL: "https://api.x.test",
  });
  assert.equal(config.MCP_ENABLED, true);
  assert.equal(loadServerConfig(live).MCP_ENABLED, false);
});

await test("a live deployment refuses placeholder secrets", () => {
  assert.throws(
    () =>
      loadServerConfig({ NODE_ENV: "development", DEPLOYMENT: "production" }),
    /SESSION_SECRET/u,
  );
});

await test("NODE_ENV=production refuses to start without the Razorpay keys", () => {
  assert.throws(
    () => loadServerConfig({ NODE_ENV: "production", ...secrets }),
    /RAZORPAY_KEY_ID/u,
  );
});

await test("PAYMENTS_REQUIRED=false lets a self-hosted production start without payment keys", () => {
  const config = loadServerConfig({
    NODE_ENV: "production",
    PAYMENTS_REQUIRED: "false",
    ...secrets,
  });
  assert.equal(config.PRODUCTION_DEPLOYMENT, true);
  assert.equal(config.PAYMENTS_REQUIRED, false);
});

await test("a live deployment starts without payment gateway keys (not a protection)", () => {
  assert.doesNotThrow(() => loadServerConfig(live));
});

await test("private-network and localhost pages get no access on a live deployment", () => {
  const liveMatcher = createCorsMatcher(
    loadServerConfig({ ...live, WEB_URL: "https://academy.example" }),
  );
  for (const origin of [
    "http://192.168.1.50:3000",
    "http://10.0.0.7",
    "http://172.16.4.4",
    "http://localhost:3000",
    "http://127.0.0.1:4173",
  ]) {
    assert.equal(liveMatcher.isAllowedOrigin(origin), false, origin);
  }
  assert.equal(liveMatcher.isAllowedOrigin("https://academy.example"), true);

  const devMatcher = createCorsMatcher(
    loadServerConfig({ NODE_ENV: "development" }),
  );
  assert.equal(devMatcher.isAllowedOrigin("http://192.168.1.50:3000"), true);
  assert.equal(devMatcher.isAllowedOrigin("http://localhost:3000"), true);
});
