import { z } from "zod";
import { config } from "../../config.ts";
import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createVeoAiRunnerDeps } from "./tools/runner-deps.ts";
import { createVeoAiController } from "./veo-ai.controller.ts";

const tags = ["VeoAI"];

/**
 * VeoAI tools for staff: read a course, check and save drafts. Each tool
 * checks the course permission itself, counts against a per-person limit
 * and writes one audit row (veo_ai_tool_calls).
 */
const veoAiRoutes: RoutePlugin = async (app, options) => {
  // What it asks to have confirmed can only be confirmed with this on.
  if (!config.MCP_ENABLED) return;
  const { requires } = createPermissionPreHandlers(options.database);
  const controller = createVeoAiController(createVeoAiRunnerDeps(app, options));

  app.post(
    "/veo-ai/tools/:name",
    {
      // Staff who read courses; the tool checks the course itself.
      preHandler: requires("course.read", "platform"),
      schema: {
        operationId: "callVeoAiTool",
        tags,
        summary: "Run one VeoAI tool (read a course, check or save a draft)",
        params: z.object({ name: z.string().max(80) }),
        body: z.record(z.string(), z.unknown()).optional(),
        response: {
          200: jsonResponse("The tool's answer", z.unknown()),
          400: errorResponse("Invalid input"),
          401: errorResponse("Authentication required"),
          403: errorResponse("Forbidden"),
          404: errorResponse("No such tool, course or lesson"),
          429: errorResponse("Too many tool calls"),
        },
      },
    },
    controller.callTool,
  );
};

export default veoAiRoutes;
