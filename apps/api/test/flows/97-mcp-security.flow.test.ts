/**
 * What must never work with a connected AI app, and what ends a connection:
 * a change of the account's email, "sign out everywhere", its second step
 * switched off, its staff role gone. The admin's switch survives a save of
 * the other security settings. The tokens work on `/mcp` only, and nothing
 * else works there. A page inside VS Code cannot make or end a connection.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { grantPlatformRole, revokePlatformRole } from "@veolms/database";

import { sql } from "kysely";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  newLearner,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import {
  allow,
  codeIn,
  startSignIn,
  swapCode,
} from "./setup/ai-app-sign-in.ts";
import { enrolTotp } from "./setup/flow-mfa.ts";

// App modules load after the flow setup has pointed the settings at the
// flow database.
const { createAiConnectionService } =
  await import("../../src/modules/auth/ai-connections/ai-connections.service.ts");
const { createConnectService } =
  await import("../../src/modules/auth/ai-connections/connect.service.ts");
const { createOAuthService } =
  await import("../../src/modules/auth/oauth-server/oauth-server.service.ts");
const { createSessionService } =
  await import("../../src/modules/auth/session/session.service.ts");
const { takeConnectionTurn } =
  await import("../../src/modules/auth/ai-connections/connection-turns.ts");
const { revokeOtherUserSessions } =
  await import("../../src/modules/auth/session/session.repository.ts");
const { createPendingActionService } =
  await import("../../src/modules/veo-ai/confirm/pending-actions.service.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const connections = createAiConnectionService({
  database: flow.database,
  sessionService: createSessionService({ database: flow.database }),
});
const pending = createPendingActionService({ database: flow.database });

/** An instructor with an authenticator app, signed in. */
async function staff(label: string) {
  const { userId, learner } = await signedUpLearner(flow, label);
  await grantPlatformRole(flow.database, {
    userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  clearAllCaches();
  const client = flow.visitor();
  assert.equal((await client.signIn(learner.email)).status, 200);
  const codes = await enrolTotp(client);
  return { client, userId, email: learner.email, codes };
}

/** A working key of the person, with a request waiting for their Confirm. */
async function keyWithRequest(userId: string) {
  const { key, connection } = await connections.createKey(
    {
      userId,
      appName: "Test key",
      scopes: ["procodrr.read"],
      mfaAt: new Date(),
    },
    flow.database,
  );
  const { confirmId } = await pending.create(
    { id: userId, connectionId: connection.id },
    {
      door: "courses_change",
      action: "publish_course",
      courseId: null,
      input: {},
      stamp: null,
      summary: "Publish.",
      pageSummary: "Publish.",
      proof: false,
    },
  );
  assert.ok(await connections.authenticate(key), "the key works at first");
  return { key, connectionId: connection.id, confirmId };
}

async function assertEnded(
  made: Awaited<ReturnType<typeof keyWithRequest>>,
  why: string,
) {
  // Read before the key is tried: trying it would end it by itself.
  const row = await flow.database
    .selectFrom("ai_connections")
    .select("revoked_at")
    .where("id", "=", made.connectionId)
    .executeTakeFirstOrThrow();
  assert.ok(row.revoked_at, `${why}: revoked`);
  const request = await flow.database
    .selectFrom("pending_actions")
    .select("state")
    .where("id", "=", made.confirmId)
    .executeTakeFirstOrThrow();
  assert.equal(request.state, "cancelled", `${why}: its request`);
  assert.equal(await connections.authenticate(made.key), null, why);
}

await test("the switch for AI apps is off until an admin turns it on, and other saves leave it", async () => {
  // The flow files share a database, and an earlier one saved this switch.
  await sql`
    update platform_settings
    set settings = settings #- '{security,allowAiApps}'
  `.execute(flow.database);
  clearAllCaches();
  const read = async () =>
    (
      await admin.get<{ settings: { security: { allowAiApps: boolean } } }>(
        "/v1/platform/settings",
      )
    ).body.data!.settings.security.allowAiApps;
  const save = (security: Record<string, unknown>) =>
    admin.patch("/v1/platform/settings", { security });
  assert.equal(await read(), false);
  assert.equal((await save({ allowAiApps: true })).status, 200);
  assert.equal(await read(), true);
  assert.equal((await save({ maxDevicesPerStudent: 3 })).status, 200);
  assert.equal(await read(), true);
  assert.equal((await save({ allowAiApps: false })).status, 200);
  assert.equal((await save({ maxDevicesPerStudent: 3 })).status, 200);
  assert.equal(await read(), false);
  assert.equal((await save({ allowAiApps: true })).status, 200);
});

await test("a new email address ends the person's connections", async () => {
  const person = await staff("mcpemail");
  const made = await keyWithRequest(person.userId);
  const other = await staff("mcpother");
  const untouched = await keyWithRequest(other.userId);
  const next = newLearner("mcpmoved").email;
  const base = "/v1/auth/me/contact-changes";
  const started = await person.client.post<{ id: string }>(base, {
    channel: "email",
  });
  const id = started.body.data!.id;
  await person.client.post(`${base}/${id}/current`, {
    code: flow.email.lastCodeFor(person.email),
  });
  await person.client.post(`${base}/${id}/new`, { value: next });
  const done = await person.client.post(`${base}/${id}/confirm`, {
    value: next,
    code: flow.email.lastCodeFor(next),
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await assertEnded(made, "email change");
  assert.ok(await connections.authenticate(untouched.key), "another person's");
});

await test("signing out everywhere ends the person's connections", async () => {
  const person = await staff("mcpsignout");
  const made = await keyWithRequest(person.userId);
  // The page first asks for a code by email; that step has its own tests.
  await flow.database
    .updateTable("sessions")
    .set({ active_sessions_verified_at: new Date() })
    .where("user_id", "=", person.userId)
    .execute();
  const done = await person.client.post("/v1/auth/sessions/revoke-all");
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await assertEnded(made, "sign out everywhere");
});

await test("switching the authenticator app off ends the person's connections", async () => {
  const person = await staff("mcpmfaoff");
  const made = await keyWithRequest(person.userId);
  const done = await person.client.delete("/v1/auth/totp");
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await assertEnded(made, "authenticator off");
});

await test("setting up a new authenticator app ends the person's connections", async () => {
  const person = await staff("mcpmfanew");
  const made = await keyWithRequest(person.userId);
  await enrolTotp(person.client);
  await assertEnded(made, "new authenticator");
});

await test("losing the staff role ends the person's connections", async () => {
  const person = await staff("mcprole");
  const made = await keyWithRequest(person.userId);
  const done = await admin.put(`/v1/team/members/${person.userId}/roles`, {
    roleIds: [],
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await assertEnded(made, "role removed");
});

const allowAiApps = (allowAiApps: boolean) =>
  admin.patch("/v1/platform/settings", { security: { allowAiApps } });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const LIST = { jsonrpc: "2.0", id: 1, method: "tools/list" };
/** A call to `/mcp` as an AI app sends it. */
const mcp = (headers: Record<string, string>, client = flow.visitor()) =>
  client.request("POST", "/mcp", LIST, {
    accept: "application/json, text/event-stream",
    ...headers,
  });

/** The person's sign-in inside a page shown by the VS Code extension. */
async function vsCodePage(browser: FlowClient) {
  const handoff = await browser.post<{ code: string }>(
    "/v1/auth/editor/handoff",
  );
  assert.equal(handoff.status, 200, JSON.stringify(handoff.body));
  const editor = flow.visitor();
  const exchanged = await editor.post<{ token: string }>(
    "/v1/auth/editor/exchange",
    { code: handoff.body.data!.code },
  );
  const embed = await editor.request<{ code: string }>(
    "POST",
    "/v1/auth/editor/embed-code",
    {},
    bearer(exchanged.body.data!.token),
  );
  const page = flow.visitor();
  await page.request(
    "GET",
    `/v1/auth/editor/embed?code=${encodeURIComponent(embed.body.data!.code)}&next=${encodeURIComponent("/lessons/1?embed=editor")}`,
    undefined,
    { "sec-fetch-dest": "iframe" },
  );
  assert.ok(await page.whoAmI(), "the page is signed in");
  return page;
}

await test("a page inside VS Code cannot make a key, list or end a connection", async () => {
  const person = await staff("mcpvscode");
  const made = await keyWithRequest(person.userId);
  const page = await vsCodePage(person.client);
  const answers = [
    await page.post("/v1/ai-connections/keys", {
      name: "Mine",
      proof: { kind: "code", code: person.codes[0] },
    }),
    await page.get("/v1/ai-connections"),
    await page.delete(`/v1/ai-connections/${made.connectionId}`),
  ];
  for (const answer of answers) {
    assert.equal(answer.status, 401);
    assert.equal(answer.body.error?.code, "SESSION_REQUIRED");
  }
  assert.ok(await connections.authenticate(made.key));
});

await test("/mcp takes a live token in the Authorization header, and nothing else", async () => {
  const person = await staff("mcpdoor");
  const { key } = await keyWithRequest(person.userId);
  assert.equal((await mcp(bearer(key))).status, 200);
  const connection = await connections.createConnection({
    userId: person.userId,
    appName: "Test app",
    clientId: "veo_client_test",
    returnHost: "localhost",
    checked: false,
    scopes: ["procodrr.read"],
    mfaAt: new Date(),
  });
  const tokens = await connections.issueTokens(connection);
  assert.equal((await mcp(bearer(tokens.accessToken))).status, 200);

  assert.equal((await mcp(bearer(tokens.refreshToken))).status, 401);
  assert.equal((await mcp(bearer("veo_key_made-up"))).status, 401);
  assert.equal((await mcp({}, person.client)).status, 401, "the cookie alone");
  assert.equal(
    (await mcp({ ...bearer(key), origin: "https://evil.test" })).status,
    403,
  );
  for (const method of ["GET", "DELETE"] as const) {
    const answer = await flow
      .visitor()
      .request(method, "/mcp", undefined, bearer(key));
    assert.equal(answer.status, 405, method);
  }

  // Swapping the refresh token: the new ones work, using the old one again
  // ends the whole connection.
  const next = await connections.rotate(tokens.refreshToken, "veo_client_test");
  assert.equal((await mcp(bearer(next!.accessToken))).status, 200);
  assert.equal(
    await connections.rotate(tokens.refreshToken, "veo_client_test"),
    null,
  );
  assert.equal((await mcp(bearer(next!.accessToken))).status, 401);
});

await test("a refresh token used twice at once gives new tokens once, and ends the connection", async () => {
  const person = await staff("mcptwice");
  const connection = await connections.createConnection({
    userId: person.userId,
    appName: "Test app",
    clientId: "veo_client_twice",
    returnHost: "localhost",
    checked: false,
    scopes: ["procodrr.read"],
    mfaAt: new Date(),
  });
  const { refreshToken } = await connections.issueTokens(connection);
  assert.equal(await connections.rotate(refreshToken, "another_app"), null);
  const both = await Promise.all([
    connections.rotate(refreshToken, "veo_client_twice"),
    connections.rotate(refreshToken, "veo_client_twice"),
  ]);
  assert.equal(both.filter(Boolean).length, 1);
  const row = await flow.database
    .selectFrom("ai_connections")
    .select("revoked_at")
    .where("id", "=", connection.id)
    .executeTakeFirstOrThrow();
  assert.ok(row.revoked_at);
});

await test("the admin's switch stops every connected app at once", async () => {
  const person = await staff("mcpswitch");
  const { key } = await keyWithRequest(person.userId);
  assert.equal((await allowAiApps(false)).status, 200);
  const off = await mcp(bearer(key));
  assert.equal(off.status, 403);
  assert.match(JSON.stringify(off.body), /Connected AI apps are turned off\./);
  const refused = await person.client.post("/v1/ai-connections/keys", {
    name: "While off",
    proof: { kind: "code", code: person.codes[0] },
  });
  assert.equal(refused.status, 403);
  assert.equal((await allowAiApps(true)).status, 200);
  assert.equal((await mcp(bearer(key))).status, 200);
});

await test("with the staff role gone, the next call is signed out", async () => {
  const person = await staff("mcpexstaff");
  const { key } = await keyWithRequest(person.userId);
  // Taken in the database, so only the check at the call itself can notice.
  await flow.database.transaction().execute((trx) =>
    revokePlatformRole(trx, {
      userId: person.userId,
      roleId: SYSTEM_ROLES.instructor.id,
    }),
  );
  clearAllCaches();
  assert.equal((await mcp(bearer(key))).status, 401);
});

await test("an AI app's token is signed out everywhere but on /mcp", async () => {
  const person = await staff("mcpelsewhere");
  const { key } = await keyWithRequest(person.userId);
  const connection = await connections.createConnection({
    userId: person.userId,
    appName: "Test app",
    clientId: "veo_client_else",
    returnHost: "localhost",
    checked: false,
    scopes: ["procodrr.read"],
    mfaAt: new Date(),
  });
  const { accessToken } = await connections.issueTokens(connection);
  const course = await createCourse(flow, { lessons: [{}] });
  for (const token of [key, accessToken]) {
    const as = (method: "GET" | "POST", url: string) =>
      flow
        .visitor()
        .request(
          method,
          url,
          method === "POST" ? {} : undefined,
          bearer(token),
        );
    for (const answer of [
      await as("POST", "/v1/auth/editor/embed-code"),
      await as(
        "GET",
        `/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}/notes`,
      ),
      await as("GET", "/v1/ai-connections"),
      await as("POST", "/v1/veo-ai/tools/list_my_courses"),
    ])
      assert.equal(answer.status, 401, JSON.stringify(answer.body));
  }
});

/** A person who has just pressed Allow, and the code their app was given. */
async function allowed(label: string) {
  const person = await staff(label);
  const attempt = await startSignIn(flow);
  const answer = await allow(person.client, attempt, person.codes[0]);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return { person, attempt, code: codeIn(answer.body.data!.redirectTo) };
}

await test("a sign-in code works only for the app that asked, as it asked", async () => {
  for (const [label, more, error] of [
    ["verifier", { code_verifier: "x".repeat(43) }, "invalid_grant"],
    [
      "address",
      { redirect_uri: "http://localhost:7777/other" },
      "invalid_grant",
    ],
    ["app", { client_id: "veo_client_other" }, "invalid_grant"],
    ["resource", { resource: "https://evil.test/mcp" }, "invalid_target"],
  ] as const) {
    const { attempt, code } = await allowed(`code${label}`);
    const refused = await swapCode(flow, attempt, code, more);
    assert.equal(refused.status, 400, label);
    assert.equal(refused.body.error, error, label);
    assert.equal(refused.body.access_token, undefined, label);
    if (error === "invalid_target") continue;
    // The wrong try used the code up, so nobody can go on guessing.
    const right = await swapCode(flow, attempt, code);
    assert.equal(right.body.error, "invalid_grant", label);
  }
});

await test("who lost the staff role after Allow gets no connection and no notice", async () => {
  const { person, attempt, code } = await allowed("codeexstaff");
  // Taken in the database, so only the check at the swap can notice.
  await flow.database.transaction().execute((trx) =>
    revokePlatformRole(trx, {
      userId: person.userId,
      roleId: SYSTEM_ROLES.instructor.id,
    }),
  );
  clearAllCaches();
  const refused = await swapCode(flow, attempt, code);
  assert.equal(refused.body.error, "invalid_grant");
  const rows = await flow.database
    .selectFrom("ai_connections")
    .select("id")
    .where("user_id", "=", person.userId)
    .execute();
  assert.deepEqual(rows, []);
});

await test("an app's own file is kept for a day, and only when staff may allow it", async () => {
  const learner = await signedUpLearner(flow, "filelearner");
  const person = await staff("filestaff");
  const { request } = await startSignIn(flow);
  const clientId = "https://app.flow.test/client.json";
  let name = "First name";
  let reads = 0;
  const connect = createConnectService({
    database: flow.database,
    connections,
    oauth: createOAuthService({
      database: flow.database,
      connections,
      resource: request.resource,
      fetchMetadata: async () => {
        reads += 1;
        return { name, redirectUris: [request.redirectUri] };
      },
    }),
    // Not reached: nobody presses Allow here.
    mfaService: {
      verifyTotpCode: () => assert.fail(),
      verifyPasskeyLogin: () => assert.fail(),
    },
    platformSettings: { allowsAiApps: async () => true },
    issuer: "https://api.flow.test",
  });
  const ask = { ...request, codeChallengeMethod: "S256" as const, clientId };
  const saved = () =>
    flow.database
      .selectFrom("ai_clients")
      .select("name")
      .where("id", "=", clientId)
      .executeTakeFirst();

  const seen = await connect.previewConsent(learner.userId, ask);
  assert.equal(seen.eligibility, "not_staff");
  const session = { userId: learner.userId, sessionId: "unused" };
  await connect.answerConsent(session, {
    ...ask,
    allow: false,
    write: false,
    confirm: false,
  });
  assert.equal(await saved(), undefined, "a learner fills no storage");

  await connect.previewConsent(person.userId, ask);
  assert.deepEqual(await saved(), { name: "First name" });
  const before = reads;
  await connect.previewConsent(person.userId, ask);
  assert.equal(reads, before, "the saved copy is used");
  name = "Second name";
  await flow.database
    .updateTable("ai_clients")
    .set({ fetched_at: new Date(Date.now() - 25 * 3_600_000) })
    .where("id", "=", clientId)
    .execute();
  const later = await connect.previewConsent(person.userId, ask);
  assert.equal(later.appName, "Second name");
});

await test("a sign-in code is over after 60 seconds, and after signing out everywhere", async () => {
  const late = await allowed("codelate");
  const saved = await flow.database
    .selectFrom("ai_auth_codes")
    .select("expires_at")
    .where("user_id", "=", late.person.userId)
    .executeTakeFirstOrThrow();
  const left = saved.expires_at.getTime() - Date.now();
  assert.ok(left > 0 && left <= 60_000, String(left));
  await flow.database
    .updateTable("ai_auth_codes")
    .set({ expires_at: new Date(Date.now() - 1) })
    .where("user_id", "=", late.person.userId)
    .execute();
  const refused = await swapCode(flow, late.attempt, late.code);
  assert.equal(refused.body.error, "invalid_grant");

  const gone = await allowed("codegone");
  await flow.database
    .updateTable("sessions")
    .set({ active_sessions_verified_at: new Date() })
    .where("user_id", "=", gone.person.userId)
    .execute();
  const out = await gone.person.client.post("/v1/auth/sessions/revoke-all");
  assert.equal(out.status, 200, JSON.stringify(out.body));
  const after = await swapCode(flow, gone.attempt, gone.code);
  assert.equal(after.body.error, "invalid_grant");
});

await test("a connection being made while its person signs out everywhere ends too", async () => {
  const person = await staff("mcpatonce");
  let signedOut: Promise<void> | undefined;
  const { connection } = await flow.database
    .transaction()
    .execute(async (trx) => {
      await takeConnectionTurn(trx, person.userId);
      const made = await connections.createKey(
        {
          userId: person.userId,
          appName: "At once",
          scopes: ["procodrr.read"],
          mfaAt: new Date(),
        },
        trx,
      );
      signedOut = revokeOtherUserSessions(flow.database, person.userId, null);
      // Time to look for connections before this one is saved.
      await new Promise((resolve) => setTimeout(resolve, 300));
      return made;
    });
  await signedOut;
  const row = await flow.database
    .selectFrom("ai_connections")
    .select("revoked_at")
    .where("id", "=", connection.id)
    .executeTakeFirstOrThrow();
  assert.ok(row.revoked_at);
});

await test("no key or code is saved once the person is signed out or their second step is gone", async () => {
  const { request } = await startSignIn(flow);
  for (const [label, takeAway] of [
    [
      "mcplateout",
      ({ userId }) => revokeOtherUserSessions(flow.database, userId, null),
    ],
    [
      "mcplatemfa",
      async ({ client }) => {
        assert.equal((await client.delete("/v1/auth/totp")).status, 200);
      },
    ],
  ] satisfies [
    string,
    (person: Awaited<ReturnType<typeof staff>>) => Promise<void>,
  ][]) {
    const person = await staff(label);
    const { id: sessionId } = await flow.database
      .selectFrom("sessions")
      .select("id")
      .where("user_id", "=", person.userId)
      .where("revoked_at", "is", null)
      .executeTakeFirstOrThrow();
    const connect = createConnectService({
      database: flow.database,
      connections: {
        ...connections,
        accountState: async () => ({ roles: ["instructor"], state: "ok" }),
      },
      oauth: createOAuthService({
        database: flow.database,
        connections,
        resource: request.resource,
      }),
      mfaService: {
        // The proof is right, and just after it the right to it goes.
        verifyTotpCode: async () => {
          await takeAway(person);
          return { message: "ok" };
        },
        verifyPasskeyLogin: () => assert.fail(),
      },
      platformSettings: { allowsAiApps: async () => true },
      issuer: "https://api.flow.test",
    });
    const session = { userId: person.userId, sessionId };
    const proof = { kind: "code" as const, code: "123456" };
    await assert.rejects(
      connect.makeKey(session, {
        name: "Late",
        write: false,
        confirm: false,
        proof,
      }),
      { code: "SESSION_EXPIRED" },
      label,
    );
    const rows = await flow.database
      .selectFrom("ai_connections")
      .select("id")
      .where("user_id", "=", person.userId)
      .execute();
    assert.deepEqual(rows, [], label);
  }
});

await test("an app is told how long its token really works", async () => {
  const person = await staff("mcplastminutes");
  const DAY = 24 * 3_600_000;
  const connection = await connections.createConnection({
    userId: person.userId,
    appName: "Test app",
    clientId: "veo_client_last",
    returnHost: "localhost",
    checked: false,
    scopes: ["procodrr.read"],
    mfaAt: new Date(Date.now() - 90 * DAY + 600_000),
  });
  const { expiresIn } = await connections.issueTokens(connection);
  assert.ok(expiresIn > 500 && expiresIn <= 600, String(expiresIn));
});

await test("a sign-in code used twice ends what the first use made", async () => {
  const { attempt, code } = await allowed("codetwice");
  const first = await swapCode(flow, attempt, code);
  assert.equal((await mcp(bearer(first.body.access_token!))).status, 200);
  const second = await swapCode(flow, attempt, code);
  assert.equal(second.body.error, "invalid_grant");
  assert.equal((await mcp(bearer(first.body.access_token!))).status, 401);

  const twin = await allowed("codeatonce");
  const both = await Promise.all([
    swapCode(flow, twin.attempt, twin.code),
    swapCode(flow, twin.attempt, twin.code),
  ]);
  const given = both.flatMap(({ body }) => body.access_token ?? []);
  assert.equal(given.length, 1);
  assert.equal((await mcp(bearer(given[0]!))).status, 401);
});

const PREVIEW = "/v1/ai-connections/consent/preview";

await test("a return address the app did not register, or another server's resource, is refused before anything is shown", async () => {
  const person = await staff("previewbad");
  const { request } = await startSignIn(flow);
  for (const change of [
    { redirectUri: "http://localhost:7777/other" },
    { redirectUri: "https://evil.test/cb" },
    { clientId: "veo_client_unknown" },
    { clientId: "https://127.0.0.1/app.json" },
    { resource: "https://evil.test/mcp" },
    { codeChallengeMethod: "plain" },
  ]) {
    const body = { ...request, ...change };
    const name = JSON.stringify(change);
    assert.equal((await person.client.post(PREVIEW, body)).status, 400, name);
    const cancel = await person.client.post("/v1/ai-connections/consent", {
      ...body,
      allow: false,
      write: false,
      confirm: false,
    });
    assert.equal(cancel.status, 400, name);
  }
});

await test("learners, helper accounts, and staff with no second step cannot allow an app", async () => {
  const learner = await signedUpLearner(flow, "consentlearner");
  const helper = await staff("consentta");
  await flow.database
    .insertInto("ta_accounts")
    .values({
      user_id: helper.userId,
      main_user_id: learner.userId,
      status: "active",
    })
    .execute();
  const bare = await signedUpLearner(flow, "consentbare");
  await grantPlatformRole(flow.database, {
    userId: bare.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  clearAllCaches();
  for (const [client, eligibility, code] of [
    [learner.client, "not_staff", "AI_APPS_NOT_STAFF"],
    [helper.client, "not_staff", "AI_APPS_NOT_STAFF"],
    [bare.client, "needs_mfa", "AI_APPS_NEEDS_MFA"],
  ] as const) {
    const attempt = await startSignIn(flow);
    const preview = await client.post<{ eligibility: string }>(
      PREVIEW,
      attempt.request,
    );
    assert.equal(
      preview.body.data?.eligibility,
      eligibility,
      JSON.stringify(preview.body),
    );
    const refused = await allow(client, attempt, helper.codes[0]);
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error?.code, code);
  }
});

await test("a page inside VS Code cannot see or answer the consent page", async () => {
  const person = await staff("consentvscode");
  const page = await vsCodePage(person.client);
  const attempt = await startSignIn(flow);
  for (const answer of [
    await page.post(PREVIEW, attempt.request),
    await allow(page, attempt, person.codes[0]),
  ]) {
    assert.equal(answer.status, 401);
    assert.equal(answer.body.error?.code, "SESSION_REQUIRED");
  }
});

/** The connections' rules while one read of the account fails. */
function duringAFault() {
  const faulty = new Proxy(flow.database, {
    get(target, property) {
      if (property === "selectFrom")
        return (table: "users") => {
          if (String(table).startsWith("ta_accounts"))
            throw new Error("connection lost");
          return target.selectFrom(table);
        };
      const value: unknown = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return createAiConnectionService({
    database: flow.database,
    sessionService: createSessionService({ database: faulty }),
  });
}

await test("a database fault refuses the call but does not end the connection", async () => {
  const person = await staff("mcpfault");
  const { key } = await keyWithRequest(person.userId);
  await assert.rejects(duringAFault().authenticate(key), /connection lost/u);
  assert.ok(await connections.authenticate(key), "it works again afterwards");
});

await test("a database fault during a refresh does not use the refresh token up", async () => {
  const { attempt, code } = await allowed("refreshfault");
  const { body } = await swapCode(flow, attempt, code);
  const refresh = body.refresh_token!;
  await assert.rejects(
    duringAFault().rotate(refresh, attempt.clientId),
    /connection lost/u,
  );
  const next = await connections.rotate(refresh, attempt.clientId);
  assert.ok(next, "the app's second try works");
  assert.equal((await mcp(bearer(next.accessToken))).status, 200);
});

await test("made-up tokens from one address are held back; a real app is not", async () => {
  const person = await staff("mcpflood");
  const { key } = await keyWithRequest(person.userId);
  const stranger = flow.visitor();
  const statuses: number[] = [];
  for (let index = 0; index < 61; index += 1)
    statuses.push(
      (await mcp(bearer(`veo_key_made-up-${index}`), stranger)).status,
    );
  assert.deepEqual(new Set(statuses.slice(0, 60)), new Set([401]));
  assert.equal(statuses[60], 429);
  assert.equal((await mcp(bearer(key), stranger)).status, 200);
});

await flow.close();
