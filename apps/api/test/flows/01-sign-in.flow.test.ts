/**
 * Signing up and signing in with an emailed code, and what a session is
 * good for afterwards. Every request goes through the real API.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  newLearner,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";

const flow = await startFlowApp();
// Loaded after the flow app set up the test environment.
const { config } = await import("../../src/config.ts");
const { evictCachedUserSessions } =
  await import("../../src/modules/auth/shared/session-auth-cache.ts");

await test("a new learner signs up with the code emailed to them and is signed in as a student", async () => {
  const learner = newLearner();
  const browser = flow.visitor();

  const sent = await browser.post("/v1/auth/otp/send", {
    email: learner.email,
  });
  assert.equal(sent.status, 200);
  const code = flow.email.lastCodeFor(learner.email);

  const signUp = await browser.post("/v1/auth/register", {
    email: learner.email,
    code,
    username: learner.username,
    displayName: learner.displayName,
  });
  assert.equal(signUp.status, 201);
  assert.ok(browser.signedIn, "the sign-up sets a session cookie");

  const me = await browser.get<{ email: string; roles: string[] }>(
    "/v1/auth/me",
  );
  assert.equal(me.status, 200);
  assert.equal(me.body.data?.email, learner.email);
  assert.deepEqual(me.body.data?.roles, ["student"]);
});

await test("a learner who signed up before signs in again with a new emailed code", async () => {
  const { learner, userId } = await signedUpLearner(flow);
  const laptop = flow.visitor();

  const signIn = await laptop.signIn(learner.email);

  assert.equal(signIn.status, 200);
  assert.equal(signIn.body.data?.user.id, userId);
  assert.equal(await laptop.whoAmI(), userId);
});

/** A number no other test uses, as the sign-in screen sends it. */
function newIndianNumber(): string {
  return `+919${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
}

await test("phone sign-in refuses a number with no account, and sends no code", async () => {
  const visitor = flow.visitor();

  const sent = await visitor.post("/v1/auth/otp/send", {
    phoneNo: newIndianNumber(),
    intent: "sign_in",
  });

  assert.equal(sent.status, 404);
  assert.equal(sent.body.error?.code, "PHONE_NOT_REGISTERED");
});

await test("a number staff typed for a student is not associated with any account until confirmed", async () => {
  const admin = await signedInAdmin(flow);
  const learner = newLearner("typed");
  const phoneNo = newIndianNumber();
  const created = await admin.post("/v1/students", {
    displayName: learner.displayName,
    email: learner.email,
    phoneNo,
  });
  assert.equal(created.status, 201);
  const visitor = flow.visitor();

  const signInScreen = await visitor.post("/v1/auth/otp/send", {
    phoneNo,
    intent: "sign_in",
  });
  const generalScreen = await visitor.post("/v1/auth/otp/send", { phoneNo });
  const login = await visitor.post("/v1/auth/login", {
    phoneNo,
    code: "123456",
  });

  for (const refused of [signInScreen, generalScreen, login]) {
    assert.equal(refused.status, 404);
    assert.equal(refused.body.error?.code, "PHONE_NOT_REGISTERED");
  }
  assert.equal(visitor.signedIn, false);
});

await test("a visitor who is not signed in is nobody, and is refused what needs an account", async () => {
  const visitor = flow.visitor();
  assert.equal(await visitor.whoAmI(), null);
  assert.equal((await visitor.get("/v1/auth/sessions")).status, 401);
  assert.equal((await visitor.get("/v1/enrollments/courses")).status, 401);
});

await test("a blocked account cannot sign in and its session stops working; unblocking lets it in again", async () => {
  const { client, learner, userId } = await signedUpLearner(flow, "blocked");
  assert.equal(await client.whoAmI(), userId);

  await flow.database
    .updateTable("users")
    .set({ blocked_at: new Date(), blocked_reason: "Harassing other learners" })
    .where("id", "=", userId)
    .execute();
  evictCachedUserSessions(userId);

  assert.equal(await client.whoAmI(), null, "the open session stops working");
  const refused = await flow.visitor().signIn(learner.email);
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error?.code, "ACCOUNT_BLOCKED");

  await flow.database
    .updateTable("users")
    .set({ blocked_at: null, blocked_reason: null })
    .where("id", "=", userId)
    .execute();
  const laptop = flow.visitor();
  const allowed = await laptop.signIn(learner.email);
  assert.equal(allowed.status, 200);
  assert.equal(await laptop.whoAmI(), userId);
});

await test("a person blocked everywhere by the deployment gets no code, no sign-in and no sign-up, with a blocked account's answer", async () => {
  const { setPersonBlockProvider } = await import("@veolms/config");
  const { learner } = await signedUpLearner(flow, "blockedall");
  const stranger = newLearner();
  const blocked = new Set([learner.email, stranger.email]);
  // A code asked for just before the block cannot start a session after it.
  const browser = flow.visitor();
  const earlyCode = await browser.requestCode(learner.email);
  setPersonBlockProvider(({ email }) => Boolean(email && blocked.has(email)));
  try {
    const signIn = await browser.post("/v1/auth/login", {
      email: learner.email,
      code: earlyCode,
    });
    assert.equal(signIn.status, 403);
    assert.equal(
      (signIn.body as { error?: { code?: string } }).error?.code,
      "ACCOUNT_BLOCKED",
    );
    const noCode = await flow.visitor().post("/v1/auth/otp/send", {
      email: learner.email,
    });
    assert.equal(noCode.status, 403, "no new code either");

    const code = await flow.visitor().post("/v1/auth/otp/send", {
      email: stranger.email,
    });
    assert.equal(code.status, 403, "no code is sent to sign up");
    assert.equal(
      (code.body as { error?: { code?: string } }).error?.code,
      "ACCOUNT_BLOCKED",
    );
  } finally {
    setPersonBlockProvider(null);
  }
  const allowed = await flow.visitor().signIn(learner.email);
  assert.equal(
    allowed.status,
    200,
    "with no provider nobody is blocked this way",
  );
});

await test("a wrong code does not sign anyone in", async () => {
  const { learner } = await signedUpLearner(flow);
  const browser = flow.visitor();
  const code = await browser.requestCode(learner.email);
  const wrong = code === "000000" ? "111111" : "000000";

  const signIn = await browser.post("/v1/auth/login", {
    email: learner.email,
    code: wrong,
  });

  assert.equal(signIn.status, 401);
  assert.equal(signIn.body.error?.code, "INVALID_CODE");
  assert.equal(browser.signedIn, false);
});

await test("a code signs in once: the same code cannot be used a second time", async () => {
  const { learner } = await signedUpLearner(flow);
  const first = flow.visitor();
  const code = await first.requestCode(learner.email);
  assert.equal(
    (await first.post("/v1/auth/login", { email: learner.email, code })).status,
    200,
  );

  const second = flow.visitor();
  const reused = await second.post("/v1/auth/login", {
    email: learner.email,
    code,
  });

  assert.equal(reused.status, 401);
  assert.equal(second.signedIn, false);
});

await test("after five wrong guesses even the right code is refused", async () => {
  const { learner } = await signedUpLearner(flow);
  const browser = flow.visitor();
  const code = await browser.requestCode(learner.email);
  const wrong = code === "000000" ? "111111" : "000000";

  for (let guess = 0; guess < 5; guess += 1) {
    await browser.post("/v1/auth/login", { email: learner.email, code: wrong });
  }
  const right = await browser.post("/v1/auth/login", {
    email: learner.email,
    code,
  });

  assert.equal(right.status, 401);
  assert.equal(browser.signedIn, false);
});

await test("a code that has run out is refused", async () => {
  const { learner } = await signedUpLearner(flow);
  const browser = flow.visitor();
  const code = await browser.requestCode(learner.email);
  // Ten minutes pass (OTP_TTL_MINUTES).
  await flow.database
    .updateTable("otp_codes")
    .set({ expires_at: new Date(Date.now() - 1_000) })
    .where("identifier", "=", learner.email)
    .where("consumed_at", "is", null)
    .execute();

  const signIn = await browser.post("/v1/auth/login", {
    email: learner.email,
    code,
  });

  assert.equal(signIn.status, 401);
  assert.equal(browser.signedIn, false);
});

await test("asking for a new code retires the one sent before it", async () => {
  const { learner } = await signedUpLearner(flow);
  const browser = flow.visitor();
  const firstCode = await browser.requestCode(learner.email);
  // The resend wait (OTP_RESEND_COOLDOWN_SECONDS is 1 in these tests).
  await new Promise((resolve) => setTimeout(resolve, 1_100));
  const secondCode = await browser.requestCode(learner.email);

  if (firstCode !== secondCode) {
    const old = await browser.post("/v1/auth/login", {
      email: learner.email,
      code: firstCode,
    });
    assert.equal(old.status, 401);
  }
  const current = await browser.post("/v1/auth/login", {
    email: learner.email,
    code: secondCode,
  });
  assert.equal(current.status, 200);
});

await test("an email that already has an account cannot sign up again", async () => {
  const { learner } = await signedUpLearner(flow);
  const browser = flow.visitor();
  const code = await browser.requestCode(learner.email);

  const again = await browser.post("/v1/auth/register", {
    email: learner.email,
    code,
    username: `${learner.username.slice(0, 26)}_two`,
    displayName: "Someone else",
  });

  assert.equal(again.status, 400);
});

await test("signing out ends the session: the old cookie no longer works", async () => {
  const { client } = await signedUpLearner(flow);
  const oldCookies = new Map(client.cookies);

  const signOut = await client.post("/v1/auth/logout");
  assert.equal(signOut.status, 200);
  assert.equal(client.signedIn, false);

  // Someone who copied the cookie before the sign-out tries it.
  const copy = flow.visitor();
  for (const [name, value] of oldCookies) copy.cookies.set(name, value);
  assert.equal(await copy.whoAmI(), null);
  assert.equal((await copy.get("/v1/auth/sessions")).status, 401);
});

await test("signing out of every other device keeps this one and ends the rest", async () => {
  const { client: phone, learner } = await signedUpLearner(flow);
  const laptop = flow.visitor();
  assert.equal((await laptop.signIn(learner.email)).status, 200);

  const sent = await phone.post("/v1/auth/sessions/verification/send");
  assert.equal(sent.status, 200);
  const verificationCode = flow.email.lastCodeFor(learner.email);
  const verified = await phone.post("/v1/auth/sessions/verification/verify", {
    code: verificationCode,
  });
  assert.equal(verified.status, 200);

  const revoke = await phone.post("/v1/auth/sessions/revoke-all");
  assert.equal(revoke.status, 200);

  assert.notEqual(await phone.whoAmI(), null);
  assert.equal(await laptop.whoAmI(), null);
});

await test("active sessions require their own verified email code", async () => {
  const { client, learner } = await signedUpLearner(flow);

  const locked = await client.get("/v1/auth/sessions");
  assert.equal(locked.status, 403);
  assert.equal(
    locked.body.error?.code,
    "ACTIVE_SESSIONS_VERIFICATION_REQUIRED",
  );

  const loginCode = await client.requestCode(learner.email);
  const sent = await client.post<{
    channel: string;
    maskedDestination: string;
  }>("/v1/auth/sessions/verification/send");
  assert.equal(sent.status, 200);
  assert.equal(sent.body.data?.channel, "email");
  assert.ok(sent.body.data?.maskedDestination);
  const verificationCode = flow.email.lastCodeFor(learner.email);

  const loginCodeRejected = await client.post(
    "/v1/auth/sessions/verification/verify",
    { code: loginCode },
  );
  assert.equal(loginCodeRejected.status, 400);
  assert.equal(loginCodeRejected.body.error?.code, "INVALID_CODE");

  const verified = await client.post("/v1/auth/sessions/verification/verify", {
    code: verificationCode,
  });
  assert.equal(verified.status, 200);
  const sessions = await client.get<{ id: string }[]>("/v1/auth/sessions");
  assert.equal(sessions.status, 200);
  const revoked = await client.post("/v1/auth/sessions/revoke-all");
  assert.equal(revoked.status, 200);
});

await test("a phone-only account successfully verifies active sessions using a phone code", async () => {
  const { client, userId } = await signedUpLearner(flow);
  const phoneNo = newIndianNumber();

  await flow.database
    .updateTable("users")
    .set({
      email: null,
      email_verified_at: null,
      phone_no: phoneNo,
      phone_verified_at: new Date(),
    })
    .where("id", "=", userId)
    .execute();
  evictCachedUserSessions(userId);

  const locked = await client.get("/v1/auth/sessions");
  assert.equal(locked.status, 403);
  assert.equal(
    locked.body.error?.code,
    "ACTIVE_SESSIONS_VERIFICATION_REQUIRED",
  );

  const sent = await client.post<{
    channel: string;
    maskedDestination: string;
  }>("/v1/auth/sessions/verification/send", { channel: "phone" });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.data?.channel, "phone");
  assert.equal(sent.body.data?.maskedDestination, `••••${phoneNo.slice(-4)}`);

  const phoneCode = flow.sms.lastCodeFor(phoneNo);
  const verified = await client.post("/v1/auth/sessions/verification/verify", {
    channel: "phone",
    code: phoneCode,
  });
  assert.equal(verified.status, 200);

  const sessions = await client.get("/v1/auth/sessions");
  assert.equal(sessions.status, 200);
});

await test("the send request rejects or ignores any client-supplied destination", async () => {
  const { client, learner } = await signedUpLearner(flow);
  const attackerEmail = "attacker@example.com";

  const sent = await client.post<{
    channel: string;
    maskedDestination: string;
  }>("/v1/auth/sessions/verification/send", {
    channel: "email",
    email: attackerEmail,
    destination: attackerEmail,
  });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.data?.channel, "email");

  const verificationCode = flow.email.lastCodeFor(learner.email);
  assert.ok(verificationCode);
  assert.throws(() => flow.email.lastCodeFor(attackerEmail));

  const verified = await client.post("/v1/auth/sessions/verification/verify", {
    channel: "email",
    code: verificationCode,
  });
  assert.equal(verified.status, 200);
});

await test("an email code cannot be used to verify the phone channel", async () => {
  const { client, learner, userId } = await signedUpLearner(flow);
  const phoneNo = newIndianNumber();

  await flow.database
    .updateTable("users")
    .set({ phone_no: phoneNo, phone_verified_at: new Date() })
    .where("id", "=", userId)
    .execute();
  evictCachedUserSessions(userId);

  const sentEmail = await client.post("/v1/auth/sessions/verification/send", {
    channel: "email",
  });
  assert.equal(sentEmail.status, 200);
  const emailCode = flow.email.lastCodeFor(learner.email);

  const verifyPhoneWithEmailCode = await client.post(
    "/v1/auth/sessions/verification/verify",
    {
      channel: "phone",
      code: emailCode,
    },
  );
  assert.equal(verifyPhoneWithEmailCode.status, 400);
  assert.equal(verifyPhoneWithEmailCode.body.error?.code, "INVALID_CODE");
});

await test("an account with neither email nor phone receives a 409 response", async () => {
  const { client, userId } = await signedUpLearner(flow);

  await flow.database
    .updateTable("users")
    .set({
      email: null,
      email_verified_at: null,
      phone_no: null,
      phone_verified_at: null,
    })
    .where("id", "=", userId)
    .execute();
  evictCachedUserSessions(userId);

  const sent = await client.post("/v1/auth/sessions/verification/send");
  assert.equal(sent.status, 409);

  const verify = await client.post("/v1/auth/sessions/verification/verify", {
    code: "123456",
  });
  assert.equal(verify.status, 409);
});

await test("at the device limit, a new device signs in and the one used longest ago is signed out", async () => {
  const admin = await signedInAdmin(flow);
  const limit = await admin.patch("/v1/platform/settings", {
    security: { maxDevicesPerStudent: 2 },
  });
  assert.equal(limit.status, 200);
  try {
    const { client: phone, learner, userId } = await signedUpLearner(flow);
    const laptop = flow.visitor();
    assert.equal((await laptop.signIn(learner.email)).status, 200);

    // The phone signed in first but is still in use; the laptop is the
    // device used longest ago.
    const first = await flow.database
      .selectFrom("sessions")
      .select("id")
      .where("user_id", "=", userId)
      .orderBy("created_at")
      .executeTakeFirstOrThrow();
    await flow.database
      .updateTable("sessions")
      .set({ last_used_at: new Date(Date.now() + 60_000) })
      .where("id", "=", first.id)
      .execute();

    const tablet = flow.visitor();
    const signIn = await tablet.signIn(learner.email);
    assert.equal(signIn.status, 200);
    assert.equal(await tablet.whoAmI(), userId);
    assert.equal(await phone.whoAmI(), userId);
    assert.equal(await laptop.whoAmI(), null);
  } finally {
    const reset = await admin.patch("/v1/platform/settings", {
      security: { maxDevicesPerStudent: null },
    });
    assert.equal(reset.status, 200);
  }
});

await test("sign-in also works sent as text/plain (no CORS preflight) from the site, and not from another site", async () => {
  const { learner, userId } = await signedUpLearner(flow);
  const browser = flow.visitor();
  const site = config.CORS_ORIGINS[0] ?? "https://procodrr.dev";
  const plain = (url: string, body: unknown, origin = site) =>
    browser.request("POST", url, JSON.stringify(body), {
      "content-type": "text/plain;charset=UTF-8",
      origin,
    });

  const elsewhere = await plain(
    "/v1/auth/otp/send",
    { email: learner.email },
    "https://another-site.example",
  );
  assert.equal(elsewhere.status, 403);
  assert.equal(elsewhere.body.error?.code, "ORIGIN_NOT_ALLOWED");

  const broken = await browser.request("POST", "/v1/auth/otp/send", "{oops", {
    "content-type": "text/plain;charset=UTF-8",
    origin: site,
  });
  assert.equal(broken.status, 400);

  const sent = await plain("/v1/auth/otp/send", { email: learner.email });
  assert.equal(sent.status, 200);
  const code = flow.email.lastCodeFor(learner.email);

  const signIn = await plain("/v1/auth/login", { email: learner.email, code });
  assert.equal(signIn.status, 200);
  assert.equal(await browser.whoAmI(), userId);

  const report = await plain("/v1/auth/sign-in-failures", {
    reports: [
      {
        request: "otp-send",
        kind: "unreachable",
        code: "ERR_NETWORK",
        occurredAt: new Date().toISOString(),
        elapsedMs: 150,
        online: true,
      },
    ],
  });
  assert.equal(report.status, 200);
});

await flow.close();
