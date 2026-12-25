import type { FastifyRequest } from "fastify";
import { runTool, type ToolRunnerDeps } from "./tools/registry.ts";
import type { ReadToolServices, ToolServices } from "./tools/tool-services.ts";

export function createVeoAiController(
  deps: ToolRunnerDeps<ToolServices, ReadToolServices>,
) {
  return {
    /** One tool call from the app; `/mcp` calls `runTool` with "mcp". */
    callTool: async (request: FastifyRequest) => {
      const user = request.user!;
      return await runTool(
        deps,
        { id: user.id, roles: user.roles, ip: request.ip },
        (request.params as { name: string }).name,
        request.body ?? {},
        "app",
      );
    },
  };
}
