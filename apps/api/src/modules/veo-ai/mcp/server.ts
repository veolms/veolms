import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListToolsRequestSchema,
  McpError,
  type CallToolResult,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { safeError } from "../tools/learner-codes.ts";
import { runTool, type ToolActor } from "../tools/registry.ts";
import type { VeoAiRunnerDeps } from "../tools/runner-deps.ts";
import { cutAnswer, errorText } from "./answer.ts";
import {
  doorHelp,
  inputSchemaOf,
  listTools,
  MCP_DOORS,
  MCP_GUIDE,
  noAction,
} from "./doors.ts";
import { MCP_PROMPTS, promptText } from "./prompts.ts";

const fromSchema = z.int().min(0).default(0);
const doorCallSchema = z.strictObject({
  action: z.string(),
  input: z.record(z.string(), z.unknown()).default({}),
});

const invalid = (message: string) =>
  new AppError(400, "VALIDATION_ERROR", message);

/** One person's connection, for one request: `/mcp` keeps nothing between. */
export function createMcpServer({
  deps,
  actor,
}: {
  deps: VeoAiRunnerDeps;
  actor: ToolActor;
}): Server {
  const server = new Server(
    { name: "procodrr", version: "1.0.0" },
    { capabilities: { tools: {}, prompts: {} }, instructions: MCP_GUIDE },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    try {
      return { tools: listTools(await deps.allowedJobs(actor)) };
    } catch (error) {
      deps.logger.error({ err: error }, "MCP tool list failed");
      // The SDK sends a thrown error's own message to the app.
      throw new Error(errorText(error));
    }
  });

  server.setRequestHandler(ListPromptsRequestSchema, () => ({
    prompts: MCP_PROMPTS,
  }));
  server.setRequestHandler(GetPromptRequestSchema, ({ params }) => {
    const text = promptText(params.name, params.arguments ?? {});
    if (text === undefined)
      throw new McpError(
        ErrorCode.InvalidParams,
        "There is no prompt of that name.",
      );
    return { messages: [{ role: "user", content: { type: "text", text } }] };
  });

  server.setRequestHandler(
    CallToolRequestSchema,
    async ({ params }): Promise<CallToolResult> => {
      let inputSchema: unknown;
      /** The answer of the tool or of a door's action. */
      async function answer(args: Record<string, unknown>): Promise<unknown> {
        const door = MCP_DOORS.find((item) => item === params.name);
        const inside = deps.tools.filter((job) => job.door === door);
        if (!door || inside.length === 0)
          throw new AppError(
            404,
            "VEO_AI_TOOL_NOT_FOUND",
            "There is no tool of that name. List the tools, or call whoami.",
          );
        const plain = inside.find((job) => !job.action);
        if (plain) {
          inputSchema = inputSchemaOf(plain);
          return await runTool(deps, actor, plain.name, args, "mcp");
        }
        const call = doorCallSchema.safeParse(args);
        if (!call.success)
          throw invalid('Send { "action": "...", "input": { ... } }.');
        const { action, input } = call.data;
        if (action === "help") {
          const allowed = await deps.allowedJobs(actor);
          return doorHelp(
            inside.filter((job) => allowed.includes(job)),
            input.about,
          );
        }
        const job = inside.find((item) => item.action === action);
        if (!job) throw noAction(inside);
        inputSchema = inputSchemaOf(job);
        return await runTool(deps, actor, job.name, input, "mcp");
      }

      try {
        const { from: rawFrom, ...args } = params.arguments ?? {};
        const from = fromSchema.safeParse(rawFrom);
        if (!from.success)
          throw invalid('"from" is the number the cut answer gave.');
        const text = JSON.stringify(await answer(args));
        return {
          content: [{ type: "text", text: cutAnswer(text, from.data) }],
        };
      } catch (error) {
        if (!(error instanceof AppError) || error.statusCode >= 500)
          deps.logger.error(
            { err: error, tool: params.name },
            "MCP call failed",
          );
        return {
          isError: true,
          content: [
            { type: "text", text: errorText(safeError(error), inputSchema) },
          ],
        };
      }
    },
  );
  return server;
}
