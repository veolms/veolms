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

/**
 * Signs in with Google as the sign-in page does: asks for Google's address,
 * then returns with a code. Google itself is played here: the code is
 * exchanged for `person`, who has proven their email to Google.
 */
async function signInWithGoogle(
  browser: ReturnType<typeof flow.visitor>,
  person: { sub: string; email: string },
) {
  const { setGoogleSignInProvider } = await import("@veolms/config");
  setGoogleSignInProvider(() => ({
    clientId: "flow-client.apps.googleusercontent.com",
    clientSecret: "flow-client-secret",
  }));
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "flow-access-token" });
    }
    if (url === "https://www.googleapis.com/oauth2/v3/userinfo") {
      return Response.json({
        sub: person.sub,
        email: person.email,
        email_verified: true,
        name: "Flow Google Person",
      });
    }
    return realFetch(input, init);
  }) as typeof fetch;
  try {
    const redirectUri = `${config.WEB_URL}/auth/callback`;
    const started = await browser.post<{ url: string }>("/v1/auth/oauth/url", {
      provider: "google",
      redirectUri,
    });
    assert.equal(started.status, 200);
    const state = new URL(started.body.data!.url).searchParams.get("state");
    return await browser.post<{ user: { id: string } }>(
      "/v1/auth/oauth/login",
      {
        provider: "google",
        code: "flow-google-code",
        state,
        redirectUri,
      },
    );
  } finally {
    globalThis.fetch = realFetch;
    setGoogleSignInProvider(null);
  }
}

await test("Google links to a learner whose email was proven, signs them in and tells them", async () => {
  const { learner, userId } = await signedUpLearner(flow, "googlelink");
  const sub = `flow-sub-${userId}`;
  const browser = flow.visitor();

  const signIn = await signInWithGoogle(browser, { sub, email: learner.email });

  assert.equal(signIn.status, 200);
  assert.equal(signIn.body.data?.user.id, userId);
  assert.equal(await browser.whoAmI(), userId);

  const link = await flow.database
    .selectFrom("oauth_accounts")
    .select(["user_id", "provider_email", "last_used_at"])
    .where("provider", "=", "google")
    .where("provider_user_id", "=", sub)
    .executeTakeFirstOrThrow();
  assert.equal(link.user_id, userId);
  assert.equal(link.provider_email, learner.email);
  assert.ok(link.last_used_at);

  const session = await flow.database
    .selectFrom("sessions")
    .select("auth_method")
    .where("user_id", "=", userId)
    .where("auth_method", "is not", null)
    .executeTakeFirstOrThrow();
  assert.equal(session.auth_method, "google");

  const audit = await flow.database
    .selectFrom("auth_audit_events")
    .select(["event", "method"])
    .where("subject_user_id", "=", userId)
    .execute();
  assert.deepEqual(audit, [{ event: "link.created", method: "auto_verified" }]);

  const notices = flow.email.sent.filter(
    (mail) =>
      mail.to === learner.email &&
      mail.subject.startsWith("Google was connected"),
  );
  assert.equal(notices.length, 1);
  assert.match(notices[0]!.text, /\/settings\/security/u);

  // Signing in again with the same Google account is a plain sign-in.
  const again = await signInWithGoogle(flow.visitor(), {
    sub,
    email: learner.email,
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.data?.user.id, userId);
});

/** The `link.removed` entries about a user, as who removed it and how. */
async function removedLinks(userId: string) {
  return await flow.database
    .selectFrom("auth_audit_events")
    .select(["actor_user_id", "method", "reason"])
    .where("subject_user_id", "=", userId)
    .where("event", "=", "link.removed")
    .execute();
}

await test("a learner sees and removes their Google account, stays signed in, and Google links again on the next sign-in", async () => {
  const { client, learner, userId } = await signedUpLearner(flow, "unlinkown");
  const sub = `flow-sub-${userId}`;
  const googleBrowser = flow.visitor();
  await signInWithGoogle(googleBrowser, { sub, email: learner.email });

  const listed = await googleBrowser.get<{
    accounts: { provider: string; email: string | null; linkedAt: string }[];
  }>("/v1/me/connected-accounts");
  assert.equal(listed.status, 200);
  assert.equal(listed.body.data?.accounts.length, 1);
  assert.equal(listed.body.data?.accounts[0]?.provider, "google");
  assert.equal(listed.body.data?.accounts[0]?.email, learner.email);
  assert.ok(listed.body.data?.accounts[0]?.linkedAt);
  assert.equal(
    (await flow.visitor().get("/v1/me/connected-accounts")).status,
    401,
  );

  const removed = await googleBrowser.delete(
    "/v1/me/connected-accounts/google",
  );
  assert.equal(removed.status, 204);
  // Unlinking does not sign anyone out.
  assert.equal(await googleBrowser.whoAmI(), userId);
  assert.equal(
    (
      await googleBrowser.get<{ accounts: unknown[] }>(
        "/v1/me/connected-accounts",
      )
    ).body.data?.accounts.length,
    0,
  );
  assert.deepEqual(await removedLinks(userId), [
    { actor_user_id: userId, method: "self", reason: "google" },
  ]);

  // Removing what is not there is quiet.
  assert.equal(
    (await googleBrowser.delete("/v1/me/connected-accounts/google")).status,
    204,
  );
  assert.equal((await removedLinks(userId)).length, 1);

  // Google with a verified address links again, and the notice goes again.
  const again = await signInWithGoogle(flow.visitor(), {
    sub,
    email: learner.email,
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.data?.user.id, userId);
  const notices = flow.email.sent.filter(
    (mail) =>
      mail.to === learner.email &&
      mail.subject.startsWith("Google was connected"),
  );
  assert.equal(notices.length, 2);
  void client;
});

await test("an admin removes a learner's Google account; other learners cannot", async () => {
  const admin = await signedInAdmin(flow);
  const { learner, userId } = await signedUpLearner(flow, "unlinkstaff");
  const other = await signedUpLearner(flow, "unlinkother");
  await signInWithGoogle(flow.visitor(), {
    sub: `flow-sub-${userId}`,
    email: learner.email,
  });
  const path = `/v1/students/${learner.username}/connected-accounts/google`;

  assert.equal((await other.client.delete(path)).status, 403);
  assert.equal((await flow.visitor().delete(path)).status, 401);
  assert.equal(
    (
      await flow.database
        .selectFrom("oauth_accounts")
        .select("id")
        .where("user_id", "=", userId)
        .execute()
    ).length,
    1,
  );

  assert.equal((await admin.delete(path)).status, 204);
  assert.equal(
    (
      await flow.database
        .selectFrom("oauth_accounts")
        .select("id")
        .where("user_id", "=", userId)
        .execute()
    ).length,
    0,
  );
  const adminId = await admin.whoAmI();
  assert.deepEqual(await removedLinks(userId), [
    { actor_user_id: adminId, method: "staff", reason: "google" },
  ]);
  assert.equal(
    (
      await admin.delete(
        "/v1/students/no_such_learner_zz/connected-accounts/google",
      )
    ).status,
    404,
  );
});

await test("a person blocked everywhere cannot sign up or sign in with Google, and nothing is written", async () => {
  const { setPersonBlockProvider } = await import("@veolms/config");
  const stranger = newLearner("googleblocked");
  const sub = `flow-sub-blocked-${stranger.username}`;
  setPersonBlockProvider(({ email }) => email === stranger.email);
  try {
    const browser = flow.visitor();
    const signIn = await signInWithGoogle(browser, {
      sub,
      email: stranger.email,
    });
    assert.equal(signIn.status, 403);
    assert.equal(signIn.body.error?.code, "ACCOUNT_BLOCKED");
    assert.equal(browser.signedIn, false);
  } finally {
    setPersonBlockProvider(null);
  }

  const account = await flow.database
    .selectFrom("users")
    .select("id")
    .where("email", "=", stranger.email)
    .executeTakeFirst();
  assert.equal(account, undefined, "no account was made");
  const link = await flow.database
    .selectFrom("oauth_accounts")
    .select("id")
    .where("provider_user_id", "=", sub)
    .executeTakeFirst();
  assert.equal(link, undefined, "no link was made");
});

/** A learner staff added by hand: their email has never been proven. */
async function staffAddedLearner(label: string) {
  const admin = await signedInAdmin(flow);
  const learner = newLearner(label);
  const created = await admin.post("/v1/students", {
    displayName: learner.displayName,
    email: learner.email,
  });
  assert.equal(created.status, 201);
  const account = await flow.database
    .selectFrom("users")
    .select(["id", "email_verified_at"])
    .where("email", "=", learner.email)
    .executeTakeFirstOrThrow();
  assert.equal(account.email_verified_at, null);
  return { learner, userId: account.id };
}

/** A Google sign-in held for an email code, and the code that was sent. */
async function heldGoogleSignIn(
  browser: ReturnType<typeof flow.visitor>,
  person: { sub: string; email: string },
) {
  const signIn = await signInWithGoogle(browser, person);
  assert.equal(signIn.status, 202);
  assert.equal(browser.signedIn, false);
  const challenge = signIn.body.data as unknown as {
    challengeId: string;
    maskedEmail: string;
  };
  return { challenge, code: flow.email.lastCodeFor(person.email) };
}

/** Enters a held link's code, on a site where Google sign-in is set up. */
async function confirmLink<T = unknown>(
  browser: ReturnType<typeof flow.visitor>,
  body: { challengeId: string; code: string },
) {
  const { setGoogleSignInProvider } = await import("@veolms/config");
  setGoogleSignInProvider(() => ({
    clientId: "flow-client.apps.googleusercontent.com",
    clientSecret: "flow-client-secret",
  }));
  try {
    return await browser.post<T>("/v1/auth/oauth/link/confirm", body);
  } finally {
    setGoogleSignInProvider(null);
  }
}

function otherCode(code: string): string {
  return code === "000000" ? "111111" : "000000";
}

await test("a learner staff added confirms Google with the emailed code and is signed in", async () => {
  const { learner, userId } = await staffAddedLearner("googlechallenge");
  const sub = `flow-sub-challenge-${userId}`;
  const browser = flow.visitor();

  const { challenge, code: linkCode } = await heldGoogleSignIn(browser, {
    sub,
    email: learner.email,
  });
  assert.equal(challenge.maskedEmail, `g***@flow.test`);

  // A sign-in code for the same address does not confirm the link, and the
  // link's code does not sign anyone in: each is good for its own purpose.
  const sent = await browser.post("/v1/auth/otp/send", {
    email: learner.email,
  });
  assert.equal(sent.status, 200);
  const signInCode = flow.email.lastCodeFor(learner.email);
  if (signInCode !== linkCode) {
    const withSignInCode = await confirmLink(browser, {
      challengeId: challenge.challengeId,
      code: signInCode,
    });
    assert.equal(withSignInCode.status, 400);
    assert.equal(withSignInCode.body.error?.code, "INVALID_CODE");
    const loginWithLinkCode = await browser.post("/v1/auth/login", {
      email: learner.email,
      code: linkCode,
    });
    assert.equal(loginWithLinkCode.status, 401);
    assert.equal(loginWithLinkCode.body.error?.code, "INVALID_CODE");
    assert.equal(browser.signedIn, false);
  }

  const confirmed = await confirmLink<{ user: { id: string } }>(browser, {
    challengeId: challenge.challengeId,
    code: linkCode,
  });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.headers["cache-control"], "no-store");
  assert.equal(confirmed.body.data?.user.id, userId);
  const me = await browser.get<{ id: string; emailVerified: boolean }>(
    "/v1/auth/me",
  );
  assert.equal(me.body.data?.id, userId);
  assert.equal(me.body.data?.emailVerified, true);

  const link = await flow.database
    .selectFrom("oauth_accounts")
    .select("user_id")
    .where("provider", "=", "google")
    .where("provider_user_id", "=", sub)
    .executeTakeFirstOrThrow();
  assert.equal(link.user_id, userId);
  const session = await flow.database
    .selectFrom("sessions")
    .select("auth_method")
    .where("user_id", "=", userId)
    .where("auth_method", "is not", null)
    .executeTakeFirstOrThrow();
  assert.equal(session.auth_method, "google");
  const audit = await flow.database
    .selectFrom("auth_audit_events")
    .select(["event", "method"])
    .where("subject_user_id", "=", userId)
    .orderBy("created_at")
    .execute();
  assert.deepEqual(
    audit.map((entry) => `${entry.event}:${entry.method}`),
    [
      "link.challenge_sent:google",
      ...(signInCode !== linkCode ? ["link.challenge_failed:google"] : []),
      "link.created:challenge",
    ],
  );

  // Used once; the same code cannot confirm it again.
  const again = await confirmLink(flow.visitor(), {
    challengeId: challenge.challengeId,
    code: linkCode,
  });
  assert.equal(again.status, 400);
  assert.equal(again.body.error?.code, "LINK_CHALLENGE_EXPIRED");

  // From now on Google signs this learner straight in.
  const later = await signInWithGoogle(flow.visitor(), {
    sub,
    email: learner.email,
  });
  assert.equal(later.status, 200);
  assert.equal(later.body.data?.user.id, userId);
});

await test("a held Google link is refused after five wrong codes, and once it has expired", async () => {
  const capped = await staffAddedLearner("googlecapped");
  const browser = flow.visitor();
  const { challenge, code } = await heldGoogleSignIn(browser, {
    sub: `flow-sub-capped-${capped.userId}`,
    email: capped.learner.email,
  });
  for (let guess = 0; guess < 5; guess += 1) {
    const wrong = await confirmLink(browser, {
      challengeId: challenge.challengeId,
      code: otherCode(code),
    });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.error?.code, "INVALID_CODE");
  }
  const right = await confirmLink(browser, {
    challengeId: challenge.challengeId,
    code,
  });
  assert.equal(right.status, 400);
  assert.equal(right.body.error?.code, "INVALID_CODE");
  assert.equal(browser.signedIn, false);

  const late = await staffAddedLearner("googlelate");
  const lateBrowser = flow.visitor();
  const held = await heldGoogleSignIn(lateBrowser, {
    sub: `flow-sub-late-${late.userId}`,
    email: late.learner.email,
  });
  // Ten minutes pass.
  await flow.database
    .updateTable("oauth_link_challenges")
    .set({ expires_at: new Date(Date.now() - 1_000) })
    .where("id", "=", held.challenge.challengeId)
    .execute();
  const expired = await confirmLink(lateBrowser, {
    challengeId: held.challenge.challengeId,
    code: held.code,
  });
  assert.equal(expired.status, 400);
  assert.equal(expired.body.error?.code, "LINK_CHALLENGE_EXPIRED");
  assert.equal(lateBrowser.signedIn, false);

  for (const userId of [capped.userId, late.userId]) {
    const links = await flow.database
      .selectFrom("oauth_accounts")
      .select("id")
      .where("user_id", "=", userId)
      .execute();
    assert.deepEqual(links, [], "nothing was linked");
  }
});

await test("starting Google sign-in is limited per address", async () => {
  // A visitor has an address of their own, so this spends no one else's budget.
  const browser = flow.visitor();
  const start = () =>
    browser.post("/v1/auth/oauth/url", {
      provider: "google",
      redirectUri: `${config.WEB_URL}/auth/callback`,
    });
  for (let call = 0; call < 30; call += 1) {
    assert.notEqual((await start()).status, 429, `call ${call + 1} is allowed`);
  }
  assert.equal((await start()).status, 429);
});

await flow.close();
