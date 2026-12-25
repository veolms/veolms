#!/usr/bin/env node
/**
 * Stands in for the `claude` program in the tests: reads the same options,
 * calls our server the same way and prints the same JSON lines. Its last
 * words tell the test how it was started. No AI, no cost.
 */
import { readFileSync } from "node:fs";
import { text } from "node:stream/consumers";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const print = (line: object) => console.log(JSON.stringify(line));
const args = process.argv.slice(2);
const ask = await text(process.stdin);
if (ask.includes("crash")) {
  console.error("Not signed in.");
  process.exit(1);
}
if (!args.includes("--mcp-config")) {
  // As a judge: no server, no tools.
  print({
    type: "result",
    subtype: "success",
    result: JSON.stringify({ args }),
  });
  process.exit(0);
}
const file = readFileSync(args[args.indexOf("--mcp-config") + 1]!, "utf8");
const { url, headers } = (
  JSON.parse(file) as {
    mcpServers: Record<
      string,
      { url: string; headers: { Authorization: string } }
    >;
  }
).mcpServers.procodrr!;
const authorization = headers.Authorization.replace(
  /\$\{(\w+)\}/u,
  (_, name: string) => process.env[name] ?? "",
);
const connected = !ask.includes("no server");
print({
  type: "system",
  subtype: "init",
  mcp_servers: [
    { name: "procodrr", status: connected ? "connected" : "failed" },
  ],
});
const client = new Client({ name: "stand-in", version: "1" });
await client.connect(
  new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { authorization } },
  }),
);
const answer = await client.callTool({
  name: "list_my_courses",
  arguments: {},
});
await client.close();

const usage = {
  input_tokens: 10,
  cache_creation_input_tokens: 200,
  cache_read_input_tokens: 3000,
  output_tokens: 40,
};
// Two calls in one turn repeat the message, its id and its tokens.
for (let twice = 0; twice < 2; twice += 1)
  print({ type: "assistant", message: { id: "m1", usage } });
if (ask.includes("cut off")) process.exit(0);
const over = ask.includes("budget");
print({
  type: "result",
  subtype: over ? "error_max_budget_usd" : "success",
  is_error: over,
  num_turns: 2,
  total_cost_usd: 0.25,
  usage,
  ...(over
    ? {}
    : {
        result: JSON.stringify({
          args,
          file,
          env: Object.keys(process.env),
          folder: process.cwd(),
          answer: (answer.content as { text: string }[])[0]!.text,
        }),
      }),
});
