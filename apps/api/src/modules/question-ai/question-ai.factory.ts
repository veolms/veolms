import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import type { RoutePluginOptions } from "../../lib/route-plugin.ts";
import type { AppServices } from "../../services/index.ts";
import { createAccessService } from "../access/access.service.ts";
import { createAiService } from "../ai/index.ts";
import { createAuthContext } from "../auth/shared/auth.context.ts";
import { createCodingAiService } from "../coding-practice/ai/coding-ai.service.ts";
import { createAuthoringService as createCodingAuthoringService } from "../coding-practice/authoring/authoring.service.ts";
import { createCourseService } from "../courses/course/course.service.ts";
import { createLearningActivityCredit } from "../learning-progress/index.ts";
import { createAssignmentService } from "../quizzes/assignments/assignment.service.ts";
import { createConfusionService } from "../veo-ai/index.ts";
import { createAuthoringService as createQuizAuthoringService } from "../quizzes/authoring/authoring.service.ts";
import { createQuestionJobsService } from "./question-jobs.service.ts";
import { createQuizAiService } from "./quiz-ai.service.ts";

/**
 * The quiz AI and the course-wide run, built from the same services the
 * quiz and coding routes use, so every check (permissions, academy,
 * validation) is theirs. Used by the routes and by the background worker.
 */
export function createQuestionAiServices(input: {
  database: Kysely<Database>;
  services: AppServices;
}) {
  const auth = createAuthContext(input as unknown as RoutePluginOptions);
  const courseService = createCourseService({
    database: input.database,
    services: input.services,
  });
  const ai = createAiService({
    database: input.database,
    authService: auth.authService,
  });
  const shared = {
    database: input.database,
    getAcademyId: async () =>
      (await auth.setupService.getAcademy())?.id ?? null,
    authService: auth.authService,
    courseService,
    accessService: createAccessService(),
  };
  const contextDeps = {
    database: input.database,
    storage: input.services.storage ?? null,
    courseService,
  };
  const confusion = createConfusionService({
    database: input.database,
    ai,
    authService: auth.authService,
  });
  const quizAi = createQuizAiService({ ...contextDeps, ai, confusion });
  const codingAuthoring = createCodingAuthoringService({
    ...shared,
    activityCredit: createLearningActivityCredit({
      database: input.database,
    }),
  });
  const codingAi = createCodingAiService({
    database: input.database,
    ai,
    authoring: codingAuthoring,
    courseService,
  });
  const quizAuthoring = createQuizAuthoringService(shared);
  const quizAssignments = createAssignmentService(shared);
  const jobs = createQuestionJobsService({
    ...contextDeps,
    ai,
    quizAi,
    codingAi,
    quizAuthoring,
    quizAssignments,
  });
  return {
    ai,
    quizAi,
    jobs,
    // For the VeoAI tools: the same services, so the same checks.
    contextDeps,
    confusion,
    quizAuthoring,
    quizAssignments,
    codingAuthoring,
  };
}
