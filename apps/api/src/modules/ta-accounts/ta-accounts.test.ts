import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createTaAccountRequestSchema,
  updateNoticesSenderRequestSchema,
} from "@veolms/contracts";

import {
  holdsRoleBeyondTa,
  isMfaMandatoryAccount,
} from "../auth/shared/mfa-policy.ts";
import { suggestTaEmail } from "./ta-accounts.service.ts";
import {
  codeMessage,
  describeDevice,
  signedInMessage,
} from "./ta-sign-in.service.ts";

await test("a TA email is the learner's first name at the academy's domain", () => {
  assert.equal(
    suggestTaEmail("Farhan Mazumder", "https://procodrr.com"),
    "farhan@procodrr.com",
  );
  assert.equal(
    suggestTaEmail("  José  Núñez ", "https://www.example.org/app"),
    "jose@example.org",
  );
  // Nothing sensible to offer: the admin types it.
  assert.equal(suggestTaEmail("Farhan", "http://localhost:4243"), null);
  assert.equal(suggestTaEmail("!!!", "https://procodrr.com"), null);
  assert.equal(suggestTaEmail("Farhan", "not a url"), null);
});

await test("a TA with only the TA role signs in without two-factor; another role brings it back", () => {
  assert.equal(holdsRoleBeyondTa(["student", "TA"]), false);
  assert.equal(holdsRoleBeyondTa(["TA"]), false);
  assert.equal(holdsRoleBeyondTa(["TA", "Content editor"]), true);
  assert.equal(holdsRoleBeyondTa(["admin"]), true);
  assert.equal(holdsRoleBeyondTa(["student"]), false);

  assert.equal(isMfaMandatoryAccount(false, ["student", "TA"]), false);
  assert.equal(isMfaMandatoryAccount(false, ["TA", "instructor"]), true);
  assert.equal(isMfaMandatoryAccount(false, ["admin"]), true);
});

await test("the chat message shows the code, whose account it is for, and when it expires", () => {
  const text = codeMessage("farhan@procodrr.com", "123456", 10);
  assert.match(text, /farhan@procodrr\.com/);
  assert.match(text, /123456/);
  assert.match(text, /10 minutes/);
  // The web app draws exactly this text as a code card with "Copy code"
  // (apps/web/src/chat/SignInCodeNotice.tsx).
  assert.equal(
    text,
    "123456 is your sign-in code for farhan@procodrr.com. For your security, do not share this code.\n\nThis code expires in 10 minutes.",
  );
  assert.match(
    signedInMessage("farhan@procodrr.com", "Chrome on Windows"),
    /New sign-in to farhan@procodrr\.com \(Chrome on Windows\)/,
  );
});

await test("a sign-in notice names the browser and system it came from", () => {
  assert.equal(
    describeDevice(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    ),
    "Chrome on Windows",
  );
  assert.equal(
    describeDevice(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1",
    ),
    "Safari on iPhone",
  );
  assert.equal(
    describeDevice(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0",
    ),
    "Edge on Windows",
  );
  assert.equal(describeDevice(null), null);
  assert.equal(describeDevice("curl/8.0"), null);
});

await test("making a TA needs a learner and an email; extra roles are optional", () => {
  const ok = createTaAccountRequestSchema.safeParse({
    mainUserId: "00000000-0000-4000-8000-000000000001",
    email: "farhan@procodrr.com",
  });
  assert.equal(ok.success, true);
  assert.deepEqual(ok.data?.extraRoleIds, []);
  assert.equal(
    createTaAccountRequestSchema.safeParse({
      mainUserId: "00000000-0000-4000-8000-000000000001",
      email: "not-an-email",
    }).success,
    false,
  );
});

await test("the notices chat name is required to be short and not empty", () => {
  assert.equal(
    updateNoticesSenderRequestSchema.safeParse({ name: "ProCodrr" }).success,
    true,
  );
  assert.equal(
    updateNoticesSenderRequestSchema.safeParse({ name: "" }).success,
    false,
  );
  assert.equal(
    updateNoticesSenderRequestSchema.safeParse({ name: "x".repeat(41) })
      .success,
    false,
  );
});
