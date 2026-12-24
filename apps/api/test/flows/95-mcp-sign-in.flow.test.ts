/**
 * Connecting an AI app (Claude, Codex, Gemini) to ProCodrr.
 *
 * An app that calls `/mcp` without a token is told where to sign in, in the
 * standard way, and finds what it needs at the well-known addresses. Staff
 * can also make a personal key, see it in their list and end it.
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
import { enrolTotp } from "./setup/flow-mfa.ts";

const flow = await startFlowApp();
const SCOPES = ["procodrr.read", "procodrr.write", "procodrr.confirm"];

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
  const admin = await signedInAdmin(flow);
  const on = await admin.patch("/v1/platform/settings", {
    security: { allowAiApps: true },
  });
  assert.equal(on.status, 200, JSON.stringify(on.body));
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
    notices.map((row) => row.payload),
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

await flow.close();
