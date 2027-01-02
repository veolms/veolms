import {
  lessonSearchParamsSchema,
  lessonSearchQuerySchema,
  lessonSearchResponseSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../../lib/errors.ts";
import { perAccount } from "../../../lib/rate-limits.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createAccessService } from "../../access/access.service.ts";
import { createAuthContext } from "../../auth/shared/auth.context.ts";
import { createCourseService } from "../course/course.service.ts";
import { createLessonSearchController } from "./lesson-search.controller.ts";
import { createLessonSearchService } from "./lesson-search.service.ts";

const lessonSearchRoutes: RoutePlugin = async (app, options) => {
  const { middleware } = createAuthContext(options);
  const controller = createLessonSearchController(
    createLessonSearchService({
      database: options.database,
      courseService: createCourseService({
        database: options.database,
        services: options.services,
      }),
      accessService: createAccessService(),
    }),
  );

  app.get(
    "/courses/:idOrSlug/lesson-search",
    {
      config: { rateLimit: perAccount(60, "1 minute") },
      // The same optional session as the course overview.
      preHandler: [
        middleware.authenticate,
        middleware.requireMfaVerifiedIfAuthenticated,
      ],
      schema: {
        operationId: "searchCourseLessons",
        tags: ["Courses"],
        summary: "Find where something is said in a course's lessons",
        description:
          "Every word must be said within about a minute. Only lessons this viewer may open are searched, by the rule that opens a lesson's content. Where a lesson has subtitles in several languages, each moment is listed once.",
        params: lessonSearchParamsSchema,
        querystring: lessonSearchQuerySchema,
        response: {
          200: jsonResponse("The moments found.", lessonSearchResponseSchema),
          400: errorResponse("The search is too short or too long."),
          403: errorResponse("MFA step-up required."),
          404: errorResponse("No such course for this viewer."),
          429: errorResponse("Too many searches in a minute."),
        },
      },
    },
    controller.search,
  );
};

export default lessonSearchRoutes;
