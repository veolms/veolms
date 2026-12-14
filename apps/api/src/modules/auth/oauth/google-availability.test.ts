import assert from "node:assert/strict";
import { test } from "node:test";
import type { GoogleSignInSettings } from "@veolms/config";

import { AppError } from "../../../lib/errors.ts";
import {
  assertGoogleSignInAvailable,
  resolveGoogleSignInStatus,
} from "./google-availability.ts";

const GOOGLE: GoogleSignInSettings = {
  clientId: "client.apps.googleusercontent.com",
  clientSecret: "secret",
  relay: null,
  returnOrigins: [],
  promptsOnPage: true,
  unavailableReason: null,
};

test("a feature switched off is unavailable, and the academy is not asked", async () => {
  let asked = false;
  const status = await resolveGoogleSignInStatus({
    featureOn: async () => false,
    academyEnabled: async () => {
      asked = true;
      return true;
    },
    google: GOOGLE,
  });
  assert.deepEqual(status, {
    available: false,
    reason: "disabled_by_platform",
  });
  assert.equal(asked, false);
});

test("an academy that turned Google off is unavailable", async () => {
  const status = await resolveGoogleSignInStatus({
    featureOn: async () => true,
    academyEnabled: async () => false,
    google: GOOGLE,
  });
  assert.deepEqual(status, { available: false, reason: "disabled_by_academy" });
});

test("a relay that is not configured is unavailable", async () => {
  const status = await resolveGoogleSignInStatus({
    featureOn: async () => true,
    academyEnabled: async () => true,
    google: { ...GOOGLE, unavailableReason: "relay_not_configured" },
  });
  assert.deepEqual(status, {
    available: false,
    reason: "relay_not_configured",
  });
});

test("a missing client id is not configured", async () => {
  const status = await resolveGoogleSignInStatus({
    featureOn: async () => true,
    academyEnabled: async () => true,
    google: { ...GOOGLE, clientId: "" },
  });
  assert.deepEqual(status, { available: false, reason: "not_configured" });
});

test("everything in order is available", async () => {
  const status = await resolveGoogleSignInStatus({
    featureOn: async () => true,
    academyEnabled: async () => true,
    google: GOOGLE,
  });
  assert.deepEqual(status, { available: true, reason: null });
});

test("the refusal is a generic 403 that does not name the reason", () => {
  assert.throws(
    () =>
      assertGoogleSignInAvailable({
        available: false,
        reason: "disabled_by_academy",
      }),
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.statusCode, 403);
      assert.equal(err.code, "GOOGLE_SIGN_IN_UNAVAILABLE");
      assert.equal(
        err.message,
        "Google sign-in isn't available right now. Use your email to continue.",
      );
      return true;
    },
  );
  assertGoogleSignInAvailable({ available: true, reason: null });
});
