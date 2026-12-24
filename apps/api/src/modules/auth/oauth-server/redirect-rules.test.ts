import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appLabel,
  isAllowedRedirect,
  matchesRedirect,
} from "./redirect-rules.ts";

await test("an app that registers itself may only return to this computer or claude.ai", () => {
  for (const uri of [
    "http://localhost:53124/oauth/callback",
    "http://127.0.0.1:1/anything",
    "http://[::1]:7777/cb",
    "http://localhost/cb",
    "https://claude.ai/api/mcp/auth_callback",
  ])
    assert.equal(isAllowedRedirect("dcr", uri), true, uri);
  for (const uri of [
    "http://localhost.evil.test/cb",
    "http://127.0.0.1@evil.test/cb",
    "http://user:pass@localhost/cb",
    "https://evil.test/cb",
    "http://localhost/cb#x",
    "http://localhost/cb#",
    "https://localhost/cb",
    "https://claude.ai/other",
    "https://claude.ai/api/mcp/auth_callback?next=https://evil.test",
    "javascript:alert(1)",
    "cursor://callback",
    "not an address",
    "",
  ])
    assert.equal(isAllowedRedirect("dcr", uri), false, uri);
});

await test("an app with its own web address may return to any https address or this computer", () => {
  for (const uri of ["https://app.test/cb", "http://localhost:1/cb"])
    assert.equal(isAllowedRedirect("cimd", uri), true, uri);
  for (const uri of [
    "http://app.test/cb",
    "https://user@app.test/cb",
    "https://app.test/cb#x",
    "javascript:alert(1)",
  ])
    assert.equal(isAllowedRedirect("cimd", uri), false, uri);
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
    label("dcr", "veo_client_1", "http://localhost:7777/oauth/callback"),
    { checked: false, host: "localhost" },
  );
});
