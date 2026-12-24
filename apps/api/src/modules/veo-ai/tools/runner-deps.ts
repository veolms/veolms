import type { FastifyBaseLogger } from "fastify";
import type { RoutePluginOptions } from "../../../lib/route-plugin.ts";
import { createQuestionAiServices } from "../../question-ai/question-ai.factory.ts";
import { createToolRunnerDeps } from "./tools.ts";

/** The runner as the app's route and `/mcp` both use it. */
export function createVeoAiRunnerDeps(
  options: RoutePluginOptions,
  logger: FastifyBaseLogger,
) {
  const built = createQuestionAiServices(options);
  return {
    ...createToolRunnerDeps(options.database, {
      ...built.contextDeps,
      confusion: built.confusion,
      quizAuthoring: built.quizAuthoring,
      quizAssignments: built.quizAssignments,
    }),
    logger,
  };
}

export type VeoAiRunnerDeps = ReturnType<typeof createVeoAiRunnerDeps>;
