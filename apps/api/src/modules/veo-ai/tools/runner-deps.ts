import type { FastifyInstance } from "fastify";
import type { RoutePluginOptions } from "../../../lib/route-plugin.ts";
import { createSessionService } from "../../auth/index.ts";
import { createQuestionAiServices } from "../../question-ai/question-ai.factory.ts";
import { createActAs } from "../actions/act-as.ts";
import { createCourseReads } from "./course-reads.ts";
import { createToolRunnerDeps } from "./tools.ts";

/** The runner as the app's route and `/mcp` both use it. */
export function createVeoAiRunnerDeps(
  app: FastifyInstance,
  options: RoutePluginOptions,
) {
  const logger = app.log;
  const built = createQuestionAiServices(options);
  const sessions = createSessionService({ database: options.database });
  return {
    ...createToolRunnerDeps(options.database, {
      ...built.contextDeps,
      actAs: createActAs({
        app,
        // `true`: they passed the second step (a connection needs it, and so
        // does the app's own route).
        loadUser: (id) => sessions.editorUserFor(id, true),
      }),
      reads: createCourseReads(options, logger),
      confusion: built.confusion,
      quizAuthoring: built.quizAuthoring,
      quizAssignments: built.quizAssignments,
      codingAuthoring: built.codingAuthoring,
      runEstimate: built.jobs.estimate,
    }),
    logger,
  };
}

export type VeoAiRunnerDeps = ReturnType<typeof createVeoAiRunnerDeps>;
