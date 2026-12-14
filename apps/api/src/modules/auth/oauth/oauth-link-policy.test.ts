import assert from "node:assert/strict";
import { test } from "node:test";

import { decideOauthLink, maskEmail } from "./oauth-link-policy.ts";

const verifiedUnlinked = {
  id: "u2",
  isDeleted: false,
  emailVerified: true,
  linkedSub: null,
};

await test("a Google account already linked signs its user in", () => {
  assert.deepEqual(
    decideOauthLink({
      linkedUser: { id: "u1", isDeleted: false },
      emailUser: verifiedUnlinked,
      blocked: false,
    }),
    { kind: "sign_in", userId: "u1" },
  );
});

await test("a Google account linked to a deactivated account is refused", () => {
  assert.deepEqual(
    decideOauthLink({
      linkedUser: { id: "u1", isDeleted: true },
      emailUser: null,
      blocked: false,
    }),
    { kind: "reject", code: "ACCOUNT_DEACTIVATED" },
  );
});

await test("a blocked person is refused before anything else is looked at", () => {
  for (const linkedUser of [null, { id: "u1", isDeleted: false }]) {
    for (const emailUser of [null, verifiedUnlinked]) {
      assert.deepEqual(
        decideOauthLink({ linkedUser, emailUser, blocked: true }),
        { kind: "reject", code: "ACCOUNT_BLOCKED" },
      );
    }
  }
});

await test("an unknown Google account with an unknown email makes a new account", () => {
  assert.deepEqual(
    decideOauthLink({ linkedUser: null, emailUser: null, blocked: false }),
    { kind: "create_user" },
  );
});

await test("a verified account with no Google link is linked", () => {
  assert.deepEqual(
    decideOauthLink({
      linkedUser: null,
      emailUser: verifiedUnlinked,
      blocked: false,
    }),
    { kind: "link_verified", userId: "u2" },
  );
});

await test("a verified account linked to another Google account is a mismatch", () => {
  assert.deepEqual(
    decideOauthLink({
      linkedUser: null,
      emailUser: { ...verifiedUnlinked, linkedSub: "other" },
      blocked: false,
    }),
    { kind: "reject", code: "GOOGLE_ACCOUNT_MISMATCH" },
  );
});

await test("an account whose email was never proven is asked for a code", () => {
  assert.deepEqual(
    decideOauthLink({
      linkedUser: null,
      emailUser: { ...verifiedUnlinked, emailVerified: false },
      blocked: false,
    }),
    { kind: "challenge", userId: "u2" },
  );
});

await test("a deactivated account matched by email is refused", () => {
  assert.deepEqual(
    decideOauthLink({
      linkedUser: null,
      emailUser: { ...verifiedUnlinked, isDeleted: true },
      blocked: false,
    }),
    { kind: "reject", code: "ACCOUNT_DEACTIVATED" },
  );
});

await test("an email is masked to its first character and domain", () => {
  assert.equal(maskEmail("ada.lovelace@example.com"), "a***@example.com");
  assert.equal(maskEmail("x@example.org"), "x***@example.org");
});
