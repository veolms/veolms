import { z } from "zod";
import {
  importChallengeRequestSchema,
  importChallengeResponseSchema,
  staffChallengeResponseSchema,
} from "@veolms/contracts";
import { createPermissionPreHandlers } from "../../authorization/index.ts";
import { createCourseService } from "../../courses/course/course.service.ts";
import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createChallengeStaffController } from "./challenge-staff.controller.ts";
import { createChallengeStaffService } from "./challenge-staff.service.ts";

/** A challenge file of many days, with its texts, is over Fastify's 1 MB. */
const CHALLENGE_FILE_MAX_BYTES = 2 * 1024 * 1024;

const tags = ["Coding practice"];
const courseParams = z.object({ courseId: z.uuid() });

const challengeStaffRoutes: RoutePlugin = async (app, options) => {
  const controller = createChallengeStaffController(
    createChallengeStaffService({
      database: options.database,
      courseService: createCourseService({
        database: options.database,
        services: options.services,
      }),
    }),
  );
  // The service then requires that the actor manages this course.
  const { requires } = createPermissionPreHandlers(options.database);
  const manage = requires("coding.manage", "platform");
  const errors = {
    400: errorResponse("Invalid request"),
    401: errorResponse("Authentication required"),
    403: errorResponse("Forbidden"),
    404: errorResponse("Not found"),
    409: errorResponse("Conflict"),
  };

  app.get(
    "/courses/:courseId/challenge",
    {
      schema: {
        operationId: "getCourseChallengeFile",
        tags,
        summary: "The course's challenge file and whether it is published",
        params: courseParams,
        response: {
          200: jsonResponse("The challenge", staffChallengeResponseSchema),
          ...errors,
        },
      },
      preHandler: manage,
    },
    controller.get,
  );
  app.put(
    "/courses/:courseId/challenge",
    {
      bodyLimit: CHALLENGE_FILE_MAX_BYTES,
      schema: {
        operationId: "importCourseChallenge",
        tags,
        summary: "Check a challenge file and save it when it has no errors",
        params: courseParams,
        body: importChallengeRequestSchema,
        response: {
          200: jsonResponse(
            "What the check found",
            importChallengeResponseSchema,
          ),
          ...errors,
        },
      },
      preHandler: manage,
    },
    controller.import,
  );
  app.post(
    "/courses/:courseId/challenge/publish",
    {
      schema: {
        operationId: "publishCourseChallenge",
        tags,
        summary: "Check the stored file again and publish the challenge",
        params: courseParams,
        response: {
          200: jsonResponse(
            "What the check found",
            importChallengeResponseSchema,
          ),
          ...errors,
        },
      },
      preHandler: manage,
    },
    controller.publish,
  );
  app.post(
    "/courses/:courseId/challenge/unpublish",
    {
      schema: {
        operationId: "unpublishCourseChallenge",
        tags,
        params: courseParams,
        response: {
          200: jsonResponse("The challenge", staffChallengeResponseSchema),
          ...errors,
        },
      },
      preHandler: manage,
    },
    controller.unpublish,
  );
};

export default challengeStaffRoutes;
