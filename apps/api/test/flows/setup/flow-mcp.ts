/**
 * People whose AI app is connected to `/mcp`, with the standard client an
 * app would use. Import `./mcp-env.ts` before this.
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { clearAllCaches } from "@veolms/api-core";
import { grantPlatformRole } from "@veolms/database";

import { SYSTEM_ROLES } from "../../../../../packages/database/src/seed/rbac.ts";
import { signedInAdmin, signedUpLearner, type FlowApp } from "./flow-app.ts";
import { enrolTotp } from "./flow-mfa.ts";
import { takeABreak } from "./flow-tool-calls.ts";

const { createAiConnectionService } =
  await import("../../../src/modules/auth/ai-connections/ai-connections.service.ts");
const { createSessionService } =
  await import("../../../src/modules/auth/session/session.service.ts");

export async function startMcp(flow: FlowApp) {
  const admin = await signedInAdmin(flow);
  await admin.patch("/v1/platform/settings", {
    security: { allowAiApps: true },
  });
  const connections = createAiConnectionService({
    database: flow.database,
    sessionService: createSessionService({ database: flow.database }),
  });
  await flow.app.listen({ host: "127.0.0.1", port: 0 });
  const address = new URL(
    `http://127.0.0.1:${(flow.app.server.address() as AddressInfo).port}/mcp`,
  );

  const opened: Client[] = [];

  /** A staff person whose AI app is connected with a key. */
  async function connected(
    label: string,
    role: "admin" | "instructor" | "course_manager" | "analytics_viewer",
  ) {
    const { userId, learner } = await signedUpLearner(flow, label);
    await grantPlatformRole(flow.database, {
      userId,
      roleId: SYSTEM_ROLES[role].id,
    });
    clearAllCaches();
    const browser = flow.visitor();
    await browser.signIn(learner.email);
    const backupCodes = await enrolTotp(browser);
    const { key, connection } = await connections.createKey(
      {
        userId,
        appName: "Test app",
        scopes: ["procodrr.read", "procodrr.write", "procodrr.confirm"],
        mfaAt: new Date(),
      },
      flow.database,
    );
    const client = new Client({ name: "flow", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(address, {
        requestInit: { headers: { authorization: `Bearer ${key}` } },
      }),
    );
    opened.push(client);
    /** One tool call: its text, read as JSON when it is. */
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args });
      const { text } = (result.content as { text: string }[])[0]!;
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
      return { isError: result.isError === true, text, json };
    };
    /** An action behind a door that must work: its answer. */
    const act = async (
      door: string,
      action: string,
      input: Record<string, unknown>,
    ) => {
      await takeABreak(flow, userId);
      const answer = await call(door, { action, input });
      assert.equal(answer.isError, false, `${action}: ${answer.text}`);
      // A long answer comes in parts: a test must see all of it.
      let { text } = answer;
      for (
        let cut;
        (cut = /\n\[cut: call again with "from": (\d+)\]$/u.exec(text));
      ) {
        const from = Number(cut[1]);
        const part = await call(door, { action, input, from });
        assert.equal(part.isError, false, `${action}: ${part.text}`);
        text = text.slice(0, cut.index) + part.text;
      }
      return JSON.parse(text) as Record<string, unknown>;
    };
    return {
      userId,
      learner,
      browser,
      backupCodes,
      key,
      connectionId: connection.id,
      client,
      call,
      act,
    };
  }

  /** Closes every client and the server; call it last. */
  const close = async () => {
    for (const client of opened) await client.close();
  };
  return { admin, connections, address, connected, close };
}
