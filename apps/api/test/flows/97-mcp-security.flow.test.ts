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

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  newLearner,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { enrolTotp } from "./setup/flow-mfa.ts";

// App modules load after the flow setup has pointed the settings at the
// flow database.
const { createAiConnectionService } =
  await import("../../src/modules/auth/ai-connections/ai-connections.service.ts");
const { createSessionService } =
  await import("../../src/modules/auth/session/session.service.ts");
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
  assert.ok(both.filter(Boolean).length <= 1);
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

await test("a database fault refuses the call but does not end the connection", async () => {
  const person = await staff("mcpfault");
  const { key } = await keyWithRequest(person.userId);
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
  const during = createAiConnectionService({
    database: flow.database,
    sessionService: createSessionService({ database: faulty }),
  });
  await assert.rejects(during.authenticate(key), /connection lost/u);
  assert.ok(await connections.authenticate(key), "it works again afterwards");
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
