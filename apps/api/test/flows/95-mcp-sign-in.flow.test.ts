/**
 * Connecting an AI app (Claude, Codex, Gemini) to ProCodrr.
 *
 * An app that calls `/mcp` without a token is told where to sign in, in the
 * standard way, and finds what it needs at the well-known addresses. Its
 * person then allows it in the browser. Staff can also make a personal key,
 * see it in their list and end it.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import type {
  AiConnection,
  AiConnectionsResponse,
  AiConnectionCallsResponse,
} from "@veolms/contracts";
import { grantPlatformRole } from "@veolms/database";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import {
  allow,
  codeIn,
  oauth,
  registerApp,
  RETURN_ADDRESS,
  startSignIn,
  swapCode,
} from "./setup/ai-app-sign-in.ts";
import { enrolTotp } from "./setup/flow-mfa.ts";

const { config } = await import("../../src/config.ts");

const flow = await startFlowApp();
const SCOPES = ["procodrr.read", "procodrr.write", "procodrr.confirm"];
const admin = await signedInAdmin(flow);
const on = await admin.patch("/v1/platform/settings", {
  security: { allowAiApps: true },
});
assert.equal(on.status, 200, JSON.stringify(on.body));

await test("a call with no token is told where to sign in", async () => {
  const answer = await flow.visitor().post("/mcp", {});
  assert.equal(answer.status, 401);
  assert.equal(
    answer.headers["www-authenticate"],
    'Bearer resource_metadata="https://api.flow.test/.well-known/oauth-protected-resource/mcp"',
  );
  assert.equal((await flow.visitor().post("/v1/mcp", {})).status, 404);
});

await test("the well-known files answer in the standard shape, with no wrapper of ours", async () => {
  for (const path of ["", "/mcp"]) {
    const resource = await flow
      .visitor()
      .get(`/.well-known/oauth-protected-resource${path}`);
    assert.equal(resource.status, 200);
    assert.deepEqual(resource.body, {
      resource: "https://api.flow.test/mcp",
      authorization_servers: ["https://api.flow.test"],
      scopes_supported: SCOPES,
      bearer_methods_supported: ["header"],
    });
  }
  const server = await flow
    .visitor()
    .get("/.well-known/oauth-authorization-server");
  assert.equal(server.status, 200);
  assert.deepEqual(server.body, {
    issuer: "https://api.flow.test",
    authorization_endpoint: "https://api.flow.test/oauth/authorize",
    token_endpoint: "https://api.flow.test/oauth/token",
    registration_endpoint: "https://api.flow.test/oauth/register",
    revocation_endpoint: "https://api.flow.test/oauth/revoke",
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    scopes_supported: SCOPES,
  });
});

/** An instructor, signed in; with an authenticator app unless told not to. */
async function instructor(label: string, authenticator = true) {
  const { userId, learner } = await signedUpLearner(flow, label);
  await grantPlatformRole(flow.database, {
    userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  clearAllCaches();
  const client = flow.visitor();
  await client.signIn(learner.email);
  return {
    client,
    userId,
    codes: authenticator ? await enrolTotp(client) : [],
  };
}

const callMcp = (key: string) =>
  flow.visitor().request(
    "POST",
    "/mcp",
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "list_my_courses", arguments: {} },
    },
    {
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${key}`,
    },
  );

await test("a personal key: made with a fresh code, shown once, listed, and ended by its person only", async () => {
  const a = await instructor("keya");
  const b = await instructor("keyb");
  const make = (body: Record<string, unknown>, who = a) =>
    who.client.post<{ key: string; connection: AiConnection }>(
      "/v1/ai-connections/keys",
      { name: "My script", ...body },
    );
  const proof = (code: string | undefined) => ({
    proof: { kind: "code", code },
  });

  assert.equal((await make({})).status, 400, "no proof");
  assert.equal((await make(proof("00000000"))).status, 401, "a wrong code");
  const made = await make(proof(a.codes[0]));
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const { key, connection } = made.body.data!;
  assert.match(key, /^veo_key_/u);
  assert.equal(made.headers["cache-control"], "no-store");
  assert.deepEqual(connection.scopes, ["procodrr.read"]);
  assert.equal(connection.appName, "My script");
  assert.equal(
    new Date(connection.endsAt).getTime() -
      new Date(connection.createdAt).getTime() <=
      90 * 24 * 3_600_000,
    true,
  );
  assert.equal((await make(proof(a.codes[0]))).status, 401, "a used code");

  // Only its hash is kept.
  for (const table of [
    "ai_connections",
    "ai_connection_tokens",
    "outbox_events",
  ] as const) {
    const rows = await flow.database.selectFrom(table).selectAll().execute();
    assert.ok(rows.length > 0, table);
    assert.ok(!JSON.stringify(rows).includes(key), table);
  }
  const notices = await flow.database
    .selectFrom("outbox_events")
    .select("payload")
    .where("event_type", "=", "auth.ai_app_connected")
    .execute();
  assert.deepEqual(
    notices
      .map((row) => row.payload as { recipientUserId: string })
      .filter((payload) => payload.recipientUserId === a.userId),
    [
      {
        recipientUserId: a.userId,
        connectionId: connection.id,
        appName: "My script",
        returnHost: null,
      },
    ],
  );

  assert.equal((await callMcp(key)).status, 200);
  const list = async (who: typeof a) =>
    (await who.client.get<AiConnectionsResponse>("/v1/ai-connections")).body
      .data!.connections;
  const [listed] = await list(a);
  assert.equal(listed!.id, connection.id);
  assert.ok(listed!.lastUsedAt);
  assert.deepEqual(await list(b), []);
  const callsUrl = `/v1/ai-connections/${connection.id}/calls`;
  const calls = await a.client.get<AiConnectionCallsResponse>(callsUrl);
  assert.deepEqual(
    calls.body.data!.calls.map(({ createdAt: _, ...call }) => call),
    [{ door: "list_my_courses", action: null, kind: "read", outcome: "ok" }],
  );

  const url = `/v1/ai-connections/${connection.id}`;
  assert.equal((await b.client.get(callsUrl)).status, 404);
  assert.equal((await b.client.delete(url)).status, 404);
  assert.equal((await callMcp(key)).status, 200, "still works");
  assert.deepEqual((await a.client.delete(url)).body.data, { revoked: true });
  assert.equal((await callMcp(key)).status, 401);
  assert.deepEqual(await list(a), []);
});

await test("a key may change things only when its person ticked that", async () => {
  const person = await instructor("keywrite");
  const made = await person.client.post<{ connection: AiConnection }>(
    "/v1/ai-connections/keys",
    {
      name: "Writer",
      write: true,
      confirm: true,
      proof: { kind: "code", code: person.codes[0] },
    },
  );
  assert.deepEqual(made.body.data!.connection.scopes, SCOPES);
});

await test("learners, and staff with no authenticator or passkey, cannot make a key", async () => {
  const body = { name: "x", proof: { kind: "code", code: "12345678" } };
  const learner = await signedUpLearner(flow, "keylearner");
  const refused = await learner.client.post("/v1/ai-connections/keys", body);
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error?.code, "AI_APPS_NOT_STAFF");
  const bare = await instructor("keybare", false);
  const noFactor = await bare.client.post("/v1/ai-connections/keys", body);
  assert.equal(noFactor.status, 403);
  assert.equal(noFactor.body.error?.code, "AI_APPS_NEEDS_MFA");
});

await test("an app registers itself, to return to this computer, a website or a listed app", async () => {
  const registered = await registerApp(flow);
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  assert.match(registered.body.client_id!, /^veo_client_/u);
  const kept = ["https://app.test/cb", "http://127.0.0.1:1456/cb"];
  const some = await registerApp(flow, "javascript:alert(1)", ...kept);
  assert.equal(some.status, 201);
  assert.deepEqual(some.body.redirect_uris, kept);
  const elsewhere = await registerApp(flow, "http://app.test/cb", "other://cb");
  assert.equal(elsewhere.status, 400);
  assert.equal(elsewhere.body.error, "invalid_redirect_uri");
});

await test("the browser is sent to the consent page with everything the app asked", async () => {
  const query = "client_id=a%26b&redirect_uri=http%3A%2F%2Flocalhost%2Fcb";
  const answer = await flow.visitor().get(`/oauth/authorize?${query}`);
  assert.equal(answer.status, 302);
  const to = new URL(answer.headers.location as string);
  assert.equal(to.origin, new URL(config.WEB_URL).origin);
  assert.equal(to.pathname, "/connect");
  assert.equal(to.search, `?${query}`);
});

await test("signing in with the browser: allowed with a fresh code, tokens given, refreshed, and ended when an old one is used again", async () => {
  const person = await instructor("oauthfull");
  const attempt = await startSignIn(flow);
  const preview = await person.client.post(
    "/v1/ai-connections/consent/preview",
    attempt.request,
  );
  assert.deepEqual(preview.body.data, {
    appName: "Gemini CLI MCP Client",
    returnHost: "localhost",
    checked: false,
    checkedFrom: null,
    onThisComputer: true,
    scopes: SCOPES,
    eligibility: "ok",
  });

  assert.equal((await allow(person.client, attempt, undefined)).status, 400);
  assert.equal((await allow(person.client, attempt, "00000000")).status, 401);
  const allowed = await allow(person.client, attempt, person.codes[0]);
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  const { redirectTo } = allowed.body.data!;
  assert.ok(redirectTo.startsWith(`${RETURN_ADDRESS}?`));
  assert.equal(new URL(redirectTo).searchParams.get("state"), "st&te=1");
  assert.equal(
    new URL(redirectTo).searchParams.get("iss"),
    "https://api.flow.test",
  );

  const tokens = await swapCode(flow, attempt, codeIn(redirectTo));
  assert.equal(tokens.status, 200, JSON.stringify(tokens.body));
  assert.equal(tokens.headers["cache-control"], "no-store");
  assert.match(tokens.body.access_token!, /^veo_mcp_/u);
  assert.equal(tokens.body.expires_in, 3600);
  assert.equal(tokens.body.scope, SCOPES.join(" "));
  assert.equal((await callMcp(tokens.body.access_token!)).status, 200);

  const rows = await flow.database
    .selectFrom("ai_connections")
    .selectAll()
    .where("user_id", "=", person.userId)
    .execute();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.app_name, "Gemini CLI MCP Client");
  assert.equal(rows[0]!.return_host, "localhost");
  const notices = await flow.database
    .selectFrom("outbox_events")
    .select("payload")
    .where("event_type", "=", "auth.ai_app_connected")
    .execute();
  const mine = notices.filter((row) =>
    JSON.stringify(row.payload).includes(rows[0]!.id),
  );
  assert.equal(mine.length, 1);

  const refresh = (token: string) =>
    oauth(flow, "token", {
      grant_type: "refresh_token",
      refresh_token: token,
      client_id: attempt.clientId,
    });
  const next = await refresh(tokens.body.refresh_token!);
  assert.equal(next.status, 200, JSON.stringify(next.body));
  assert.equal((await callMcp(next.body.access_token!)).status, 200);
  const again = await refresh(tokens.body.refresh_token!);
  assert.equal(again.status, 400);
  assert.equal(again.body.error, "invalid_grant");
  assert.equal((await callMcp(next.body.access_token!)).status, 401);
});

await test("only what the person ticked, of what the app asked for", async () => {
  const person = await instructor("oauthscopes");
  const attempt = await startSignIn(flow);
  const scopeOf = async (
    code: string | undefined,
    more: Record<string, unknown>,
  ) => {
    const { body } = await allow(person.client, attempt, code, more);
    return (await swapCode(flow, attempt, codeIn(body.data!.redirectTo))).body
      .scope;
  };
  assert.equal(
    await scopeOf(person.codes[0], { write: false, confirm: true }),
    "procodrr.read procodrr.confirm",
  );
  assert.equal(
    await scopeOf(person.codes[1], { scope: "procodrr.read other" }),
    "procodrr.read",
  );
});

await test("Cancel sends the person back without a code", async () => {
  const person = await instructor("oauthcancel");
  const attempt = await startSignIn(flow);
  const answer = await allow(person.client, attempt, undefined, {
    allow: false,
  });
  const back = new URL(answer.body.data!.redirectTo).searchParams;
  assert.equal(back.get("error"), "access_denied");
  assert.equal(back.get("state"), "st&te=1");
  assert.equal(back.get("code"), null);
  assert.equal(back.get("iss"), "https://api.flow.test");
});

await test("Cursor's own address is allowed and shown as an app on this computer", async () => {
  const person = await instructor("oauthcursor");
  const redirectUri = "cursor://anysphere.cursor-mcp/oauth/callback";
  const attempt = await startSignIn(flow);
  const request = {
    ...attempt.request,
    clientId: (await registerApp(flow, redirectUri)).body.client_id!,
    redirectUri,
  };
  const shown = await person.client.post<{
    returnHost: string;
    checked: boolean;
    onThisComputer: boolean;
  }>("/v1/ai-connections/consent/preview", request);
  assert.equal(shown.status, 200, JSON.stringify(shown.body));
  assert.equal(shown.body.data!.returnHost, "anysphere.cursor-mcp");
  assert.equal(shown.body.data!.checked, false);
  assert.equal(shown.body.data!.onThisComputer, true);
  const answer = await allow(
    person.client,
    { ...attempt, request },
    undefined,
    { allow: false },
  );
  assert.ok(answer.body.data!.redirectTo.startsWith(`${redirectUri}?`));
});

await test("an app that signs out ends its connection", async () => {
  const person = await instructor("oauthrevoke");
  const attempt = await startSignIn(flow);
  const allowed = await allow(person.client, attempt, person.codes[0]);
  const { body } = await swapCode(
    flow,
    attempt,
    codeIn(allowed.body.data!.redirectTo),
  );
  assert.equal(
    (await oauth(flow, "revoke", { token: "veo_mcp_unknown" })).status,
    200,
  );
  assert.equal((await callMcp(body.access_token!)).status, 200);
  assert.equal(
    (await oauth(flow, "revoke", { token: body.refresh_token! })).status,
    200,
  );
  assert.equal((await callMcp(body.access_token!)).status, 401);
});

await test("an app known by its own website shows as checked; its saved file is used for a day", async () => {
  const person = await instructor("oauthknown");
  const attempt = await startSignIn(flow);
  const clientId = "https://claude.ai/oauth/client.json";
  const redirectUri = "https://claude.ai/api/mcp/auth_callback";
  await flow.database
    .insertInto("ai_clients")
    .values({
      id: clientId,
      kind: "cimd",
      name: "Claude",
      redirect_uris: JSON.stringify([redirectUri]),
      fetched_at: new Date(),
    })
    .execute();
  const preview = await person.client.post<{
    appName: string;
    checked: boolean;
    checkedFrom: string | null;
    returnHost: string;
    onThisComputer: boolean;
  }>("/v1/ai-connections/consent/preview", {
    ...attempt.request,
    clientId,
    redirectUri,
  });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const { appName, checked, returnHost, onThisComputer } = preview.body.data!;
  assert.deepEqual(
    { appName, checked, returnHost, onThisComputer },
    {
      appName: "Claude",
      checked: true,
      returnHost: "claude.ai",
      onThisComputer: false,
    },
  );
  assert.equal(preview.body.data!.checkedFrom, "claude.ai");

  // Allowed, it stands in Connected apps with the same website.
  const known = {
    ...attempt,
    clientId,
    request: { ...attempt.request, clientId, redirectUri },
  };
  const allowed = await allow(person.client, known, person.codes[0]);
  const tokens = await swapCode(
    flow,
    known,
    codeIn(allowed.body.data!.redirectTo),
    { redirect_uri: redirectUri },
  );
  assert.equal(tokens.status, 200, JSON.stringify(tokens.body));
  const key = await person.client.post("/v1/ai-connections/keys", {
    name: "My key",
    proof: { kind: "code", code: person.codes[1] },
  });
  assert.equal(key.status, 201, JSON.stringify(key.body));
  const mine = await person.client.get<{
    connections: { id: string; appName: string; checkedFrom: string | null }[];
  }>("/v1/ai-connections");
  assert.deepEqual(
    Object.fromEntries(
      mine.body.data!.connections.map((item) => [
        item.appName,
        item.checkedFrom,
      ]),
    ),
    { Claude: "claude.ai", "My key": null },
  );
});

await test("with the admin's switch off, nobody can allow an app", async () => {
  const person = await instructor("oauthoff");
  const attempt = await startSignIn(flow);
  const admin = await signedInAdmin(flow);
  await admin.patch("/v1/platform/settings", {
    security: { allowAiApps: false },
  });
  const preview = await person.client.post<{ eligibility: string }>(
    "/v1/ai-connections/consent/preview",
    attempt.request,
  );
  assert.equal(preview.body.data!.eligibility, "switched_off");
  const refused = await allow(person.client, attempt, person.codes[0]);
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error?.code, "AI_APPS_OFF");
});

await flow.close();
