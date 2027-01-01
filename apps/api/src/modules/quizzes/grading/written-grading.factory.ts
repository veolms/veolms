import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import type { RoutePluginOptions } from "../../../lib/route-plugin.ts";
import type { AppServices } from "../../../services/index.ts";
import { createAiService } from "../../ai/index.ts";
import { createAuthContext } from "../../auth/shared/auth.context.ts";
import { createCourseService } from "../../courses/course/course.service.ts";
import { createWrittenGradingService } from "./written-grading.service.ts";

/**
 * The written-answer grading for the background worker, built from the
 * same services the quiz routes use, so the result notice names the
 * course as a submit would.
 */
export function createWrittenGradingForJobs(input: {
  database: Kysely<Database>;
  services: AppServices;
}) {
  const auth = createAuthContext(input as unknown as RoutePluginOptions);
  const courseService = createCourseService({
    database: input.database,
    services: input.services,
  });
  return createWrittenGradingService({
    database: input.database,
    ai: createAiService({
      database: input.database,
      authService: auth.authService,
    }),
    findCourse: (courseId) => courseService.findCourseById(courseId),
  });
}
