import { z } from "zod";
import {
  courseIncludeOptionSchema,
  courseIncludeOptionsListResponseSchema,
  createCourseIncludeOptionRequestSchema,
  updateCourseIncludeOptionRequestSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";

import { createCoursesContext } from "../shared/courses.context.ts";
import { createIncludeOptionsController } from "./include-options.controller.ts";
import { createIncludeOptionsService } from "./include-options.service.ts";

/**
 * The signed-in creator's own "This course includes" options. Staff who can
 * make courses only; each sees and changes only their own.
 */
const includeOptionsRoutes: RoutePlugin = async (app, options) => {
  const ctx = createCoursesContext(options);
  const service = createIncludeOptionsService({ database: options.database });
  const controller = createIncludeOptionsController({ service });
  const staffOnly = ctx.authorize("course.create", "platform");

  app.get(
    "/course-include-options",
    {
      schema: {
        operationId: "listCourseIncludeOptions",
        tags: ["Course Includes"],
        summary: "List your own options for courses' includes",
        response: {
          200: jsonResponse(
            "Your own options",
            courseIncludeOptionsListResponseSchema,
          ),
          403: errorResponse("Forbidden"),
        },
      },
      preHandler: staffOnly,
    },
    controller.listOptions,
  );

  app.post(
    "/course-include-options",
    {
      schema: {
        operationId: "createCourseIncludeOption",
        tags: ["Course Includes"],
        summary: "Write an option of your own",
        body: createCourseIncludeOptionRequestSchema,
        response: {
          201: jsonResponse("Option created", courseIncludeOptionSchema),
          400: errorResponse("Too many options"),
          403: errorResponse("Forbidden"),
          409: errorResponse("You already have an option with this title"),
        },
      },
      preHandler: staffOnly,
    },
    controller.createOption,
  );

  app.patch(
    "/course-include-options/:optionId",
    {
      schema: {
        operationId: "updateCourseIncludeOption",
        tags: ["Course Includes"],
        summary: "Change an option of your own",
        params: z.object({ optionId: z.uuid() }),
        body: updateCourseIncludeOptionRequestSchema,
        response: {
          200: jsonResponse("Option updated", courseIncludeOptionSchema),
          403: errorResponse("Forbidden"),
          404: errorResponse("Option not found"),
          409: errorResponse("You already have an option with this title"),
        },
      },
      preHandler: staffOnly,
    },
    controller.updateOption,
  );

  app.delete(
    "/course-include-options/:optionId",
    {
      schema: {
        operationId: "deleteCourseIncludeOption",
        tags: ["Course Includes"],
        summary: "Delete an option of your own",
        params: z.object({ optionId: z.uuid() }),
        response: {
          200: jsonResponse(
            "Option deleted",
            z.object({ success: z.boolean() }),
          ),
          403: errorResponse("Forbidden"),
          404: errorResponse("Option not found"),
        },
      },
      preHandler: staffOnly,
    },
    controller.deleteOption,
  );
};

export default includeOptionsRoutes;
