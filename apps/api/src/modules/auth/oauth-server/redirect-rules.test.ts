import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appLabel,
  isAllowedRedirect,
  matchesRedirect,
} from "./redirect-rules.ts";

await test("an app may return to any https address, to this computer, or to a listed app", () => {
  for (const uri of [
    "http://localhost:53124/oauth/callback",
    "http://127.0.0.1:1/anything",
    "http://[::1]:7777/cb",
    "http://localhost/cb",
    "https://claude.ai/api/mcp/auth_callback",
    "https://app.test/cb",
    "cursor://anysphere.cursor-mcp/oauth/callback",
  ])
    assert.equal(isAllowedRedirect(uri), true, uri);
  for (const uri of [
    "http://app.test/cb",
    "http://localhost.evil.test/cb",
    "http://127.0.0.1@evil.test/cb",
    "http://user:pass@localhost/cb",
    "https://user@app.test/cb",
    "https://app.test/cb#x",
    "http://localhost/cb#",
    "javascript:alert(1)",
    "data:text/html,hi",
    "file:///etc/passwd",
    "cursor://callback",
    "cursor://anysphere.cursor-mcp/oauth/callback?x=1",
    "cursor://anysphere.cursor-mcp/oauth/callback/more",
    "not an address",
    "",
  ])
    assert.equal(isAllowedRedirect(uri), false, uri);
});

await test("a return address must be the registered one; on this computer the port may differ", () => {
  const local = ["http://localhost:1/cb"];
  assert.equal(matchesRedirect(local, "http://localhost:1/cb"), true);
  assert.equal(matchesRedirect(local, "http://localhost:9/cb"), true);
  assert.equal(matchesRedirect(local, "http://localhost:9/cb2"), false);
  assert.equal(matchesRedirect(local, "http://localhost:9/cb?x=1"), false);
  assert.equal(matchesRedirect(local, "http://127.0.0.1:1/cb"), false);
  assert.equal(matchesRedirect(local, "http://x@localhost:9/cb"), false);
  assert.equal(matchesRedirect(local, "http://localhost:9/cb#x"), false);
  const web = ["https://app.test/cb"];
  assert.equal(matchesRedirect(web, "https://app.test/cb"), true);
  assert.equal(matchesRedirect(web, "https://app.test:444/cb"), false);
  assert.equal(matchesRedirect(web, "https://app.test/cb/"), false);
});

await test("only claude.ai's own file counts as checked; no name is refused", () => {
  const label = (kind: "cimd" | "dcr", id: string, redirect: string) =>
    appLabel({ kind, id, redirectUri: redirect });
  assert.deepEqual(
    label("cimd", "https://claude.ai/mcp.json", "https://claude.ai/cb"),
    { checked: true, host: "claude.ai" },
  );
  assert.deepEqual(
    label("cimd", "https://claude.ai.evil.test/x", "https://claude.ai/cb"),
    { checked: false, host: "claude.ai.evil.test" },
  );
  assert.deepEqual(
    label("dcr", "veo_client_1", "https://claude.ai/api/mcp/auth_callback"),
    { checked: false, host: "claude.ai" },
  );
  assert.deepEqual(
    label("dcr", "veo_client_1", "https://claude.ai.evil.test/cb"),
    { checked: false, host: "claude.ai.evil.test" },
  );
  assert.deepEqual(
    label("dcr", "veo_client_1", "http://localhost:7777/oauth/callback"),
    { checked: false, host: "localhost" },
  );
});
