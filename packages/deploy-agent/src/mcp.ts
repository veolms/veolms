import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { SYSTEM_PROMPT } from "./agent/prompt.ts";
import { checkValue, type Feature } from "./settings.ts";
import { Ssh } from "./ssh.ts";
import {
  DEFAULT_INSTALL_COMMAND,
  DEPLOY_TOOLS,
  runTool,
  type DeployContext,
} from "./tools.ts";

/**
 * The deploy tools as an MCP server over stdio, for AI apps that use their
 * own model (Claude Desktop, Claude Code, Codex, Cursor, Gemini CLI, VS Code).
 * The server password, if any, comes from VEOLMS_SSH_PASSWORD in the app's
 * MCP settings, never from the AI.
 */
export async function serveMcp(version: string): Promise<void> {
  let ssh: Ssh | null = null;
  const server = new McpServer(
    { name: "veolms-deploy", title: "VeoLMS Deploy", version },
    {
      instructions: `${SYSTEM_PROMPT}\n\nThe server's login comes from this MCP server's settings (an SSH key on this computer, or VEOLMS_SSH_PASSWORD). Never ask the creator to type a password into the chat.`,
    },
  );

  /** Asks for keys with the AI app's own form (MCP elicitation): values go to us, not to the model. */
  async function askWithForm(
    feature: Feature,
    domain: string,
  ): Promise<Record<string, string> | null> {
    const properties: Record<
      string,
      { type: "string"; title: string; description?: string; default?: string }
    > = {};
    for (const field of feature.fields) {
      const fallback = field.defaultValue?.(domain);
      properties[field.key] = {
        type: "string",
        title: field.label,
        ...(field.hint ? { description: field.hint } : {}),
        ...(fallback ? { default: fallback } : {}),
      };
    }
    const result = await server.server.elicitInput({
      mode: "form",
      message: [
        `${feature.title}: ${feature.why}`,
        ...feature.steps(domain),
        `Guide: ${feature.guide}`,
      ].join("\n"),
      requestedSchema: {
        type: "object",
        properties,
        required: feature.fields
          .filter((field) => !field.optional)
          .map((field) => field.key),
      },
    });
    if (result.action !== "accept" || !result.content) return null;
    const values: Record<string, string> = {};
    for (const field of feature.fields) {
      const value = String(
        result.content[field.key] ?? field.defaultValue?.(domain) ?? "",
      ).trim();
      const problem = checkValue(field, value);
      if (problem)
        throw new Error(
          `${problem} Run configure_feature again so the creator can correct it.`,
        );
      if (value) values[field.key] = value;
    }
    return values;
  }
  const context: DeployContext = {
    async connect({ host, user, port }) {
      const same =
        ssh &&
        ssh.target.host === host &&
        ssh.target.username === user &&
        ssh.target.port === port;
      if (same && ssh) return ssh;
      ssh?.close();
      ssh = await Ssh.connect({
        host,
        port,
        username: user,
        keyPath: process.env.VEOLMS_SSH_KEY || undefined,
        password: process.env.VEOLMS_SSH_PASSWORD || undefined,
      });
      return ssh;
    },
    current: () => ssh,
    // The AI app is what the creator reads, so it passes these on.
    showSetupLink: () => false,
    showPrivately: () => false,
    get collectSettings() {
      return server.server.getClientCapabilities()?.elicitation
        ? askWithForm
        : undefined;
    },
    settingsCommand: (feature) =>
      ssh
        ? `npx veolms-deploy settings ${feature} --host ${ssh.target.host} --user ${ssh.target.username} --port ${ssh.target.port}`
        : `npx veolms-deploy settings ${feature} --host <server IP>`,
    installCommand:
      process.env.VEOLMS_INSTALL_COMMAND || DEFAULT_INSTALL_COMMAND,
  };

  for (const tool of DEPLOY_TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.schema.shape,
        annotations: {
          readOnlyHint: !tool.changes,
          destructiveHint: tool.name === "run_command",
          idempotentHint: !tool.changes,
          openWorldHint: true,
        },
      },
      async (input: Record<string, unknown>) => {
        const result = await runTool(context, tool.name, input);
        return {
          content: [{ type: "text" as const, text: result.output }],
          isError: result.isError,
        };
      },
    );
  }

  await server.connect(new StdioServerTransport());
  const stop = () => {
    ssh?.close();
    process.exit(0);
  };
  process.stdin.on("close", stop);
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
