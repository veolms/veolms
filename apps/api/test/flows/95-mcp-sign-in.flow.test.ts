/**
 * Connecting an AI app (Claude, Codex, Gemini) to ProCodrr.
 *
 * An app that calls `/mcp` without a token is told where to sign in, in the
 * standard way, and finds what it needs at the well-known addresses.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { startFlowApp } from "./setup/flow-app.ts";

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

await flow.close();
