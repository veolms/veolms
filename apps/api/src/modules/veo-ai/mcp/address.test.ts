import assert from "node:assert/strict";
import { test } from "node:test";
import { mcpAddresses } from "./address.ts";

await test("the public address of the API gives the MCP address, without a double slash", () => {
  assert.deepEqual(
    mcpAddresses({ API_PUBLIC_URL: "https://api.x.test/", API_PORT: 4000 }),
    {
      issuer: "https://api.x.test",
      resource: "https://api.x.test/mcp",
      metadataUrl:
        "https://api.x.test/.well-known/oauth-protected-resource/mcp",
    },
  );
});

await test("without a public address it is this computer's own", () => {
  assert.equal(
    mcpAddresses({ API_PUBLIC_URL: undefined, API_PORT: 4000 }).resource,
    "http://127.0.0.1:4000/mcp",
  );
});
