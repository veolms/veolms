import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { VeoAiRunnerDeps } from "../tools/runner-deps.ts";
import { createMcpServer } from "./server.ts";

await test("when the tool list fails, the app hears no server detail and we log it", async () => {
  const logged: unknown[] = [];
  const deps = {
    allowedJobs: async () => {
      throw new Error('relation "role_assignments" on db-1.internal');
    },
    logger: { error: (details: unknown) => logged.push(details) },
  } as unknown as VeoAiRunnerDeps;
  const server = createMcpServer({ deps, actor: { id: "u", roles: [] } });
  const client = new Client({ name: "test", version: "1" });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  await assert.rejects(client.listTools(), (error: Error) => {
    assert.match(error.message, /Something went wrong\./u);
    assert.doesNotMatch(error.message, /role_assignments|internal/u);
    return true;
  });
  assert.equal(logged.length, 1);
  await client.close();
});
