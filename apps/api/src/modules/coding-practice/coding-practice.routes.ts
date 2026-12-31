import { normalizeIP } from "@fastify/rate-limit";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import {
  CODING_LIMITS,
  codingAssignmentAnalyticsSchema,
  codingAssignmentSchema,
  codingExerciseSchema,
  codingHintsResponseSchema,
  codingLessonSchema,
  codingPracticeStatsSchema,
  practiceCoursesResponseSchema,
  codingSolutionResponseSchema,
  ATTEMPT_REQUEST_MAX_BYTES,
  codingSubmissionsQuerySchema,
  codingSubmissionsResponseSchema,
  courseCodingExercisesResponseSchema,
  createCodingExerciseRequestSchema,
  deviceTimeZoneSchema,
  lecturePracticeResponseSchema,
  publishCodingExerciseRequestSchema,
  restoreCodingExerciseRequestSchema,
  restoreResultSchema,
  saveCodingDraftRequestSchema,
  saveCodingDraftResponseSchema,
  sealingKeyResponseSchema,
  sendAttemptRequestSchema,
  submitCodingRequestSchema,
  submitCodingResponseSchema,
  submitCodingWebsiteResponseSchema,
  updateCodingAssignmentPlacementRequestSchema,
  updateCodingExerciseRequestSchema,
  type Permission,
} from "@veolms/contracts";
import { createAuthContext } from "../auth/shared/auth.context.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createAccessService } from "../access/access.service.ts";
import { createCourseService } from "../courses/course/course.service.ts";
import { createLearningActivityCredit } from "../learning-progress/index.ts";
import { errorResponse } from "../../lib/errors.ts";
import { answerNotModified } from "../../lib/not-modified.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { learnerCheckOptions } from "./check/check-options.ts";
import { createAnalyticsService } from "./analytics/analytics.service.ts";
import { createAuthoringService } from "./authoring/authoring.service.ts";
import { createCodingPracticeController } from "./coding-practice.controller.ts";
import { submitLimit } from "./submit-limit.ts";
import { createLearnerService } from "./learner/learner.service.ts";

/** Per-user rate limit (per process), as on the support and chat routes. */
function perUser(max: number, timeWindow: string) {
  return {
    max,
    timeWindow,
    hook: "preHandler",
    keyGenerator: (request: FastifyRequest) =>
      request.user?.id ?? normalizeIP(request.ip),
  } as const;
}

const tags = ["Coding practice"];
const success = z.strictObject({ success: z.literal(true) });
const exerciseParams = z.object({ id: z.uuid() });
const courseParams = z.object({ courseId: z.uuid() });
const lessonParams = z.object({ courseId: z.uuid(), lessonId: z.uuid() });
const assignmentParams = z.object({ assignmentId: z.uuid() });
const attemptParams = z.object({
  assignmentId: z.uuid(),
  attemptId: z.uuid(),
});

const codingPracticeRoutes: RoutePlugin = async (app, options) => {
  const auth = createAuthContext(options);
  const shared = {
    database: options.database,
    getAcademyId: async () =>
      (await auth.setupService.getAcademy())?.id ?? null,
    authService: auth.authService,
    courseService: createCourseService({
      database: options.database,
      services: options.services,
    }),
    accessService: createAccessService(),
    activityCredit: createLearningActivityCredit({
      database: options.database,
      clock: options.clock,
    }),
  };
  const controller = createCodingPracticeController({
    authoring: createAuthoringService(shared),
    learner: createLearnerService({
      ...shared,
      ...learnerCheckOptions(app.log),
    }),
    analytics: createAnalyticsService(shared),
  });
  // Exercise ids are not course ids, so the permission is checked here
  // platform-wide; the services then require that the actor manages the
  // exercise's course (an instructor only their own courses).
  const { requires } = createPermissionPreHandlers(options.database);
  const can = (permission: Permission) => requires(permission, "platform");
  const learner = auth.mfaVerified;
  const errors = {
    400: errorResponse("Invalid request"),
    401: errorResponse("Authentication required"),
    403: errorResponse("Forbidden"),
    404: errorResponse("Not found"),
    409: errorResponse("Conflict"),
  };

  app.get(
    "/courses/:courseId/coding-exercises",
    {
      schema: {
        operationId: "listCourseCodingExercises",
        tags,
        params: courseParams,
        response: {
          200: jsonResponse(
            "The course's practice exercises",
            courseCodingExercisesResponseSchema,
          ),
          ...errors,
        },
      },
      preHandler: can("coding.read"),
    },
    controller.listCourse,
  );
  app.post(
    "/courses/:courseId/coding-exercises",
    {
      schema: {
        operationId: "createCodingExercise",
        tags,
        params: courseParams,
        body: createCodingExerciseRequestSchema,
        response: {
          201: jsonResponse("Exercise created", codingExerciseSchema),
          ...errors,
        },
      },
      preHandler: can("coding.manage"),
    },
    controller.create,
  );
  app.get(
    "/coding-exercises/:id",
    {
      schema: {
        operationId: "getCodingExercise",
        tags,
        params: exerciseParams,
        response: {
          200: jsonResponse("Exercise", codingExerciseSchema),
          ...errors,
        },
      },
      preHandler: can("coding.read"),
    },
    controller.get,
  );
  app.patch(
    "/coding-exercises/:id",
    {
      schema: {
        operationId: "updateCodingExercise",
        tags,
        params: exerciseParams,
        body: updateCodingExerciseRequestSchema,
        response: {
          200: jsonResponse("Exercise saved", codingExerciseSchema),
          ...errors,
        },
      },
      preHandler: can("coding.manage"),
    },
    controller.update,
  );
  app.post(
    "/coding-exercises/:id/publish",
    {
      schema: {
        operationId: "publishCodingExercise",
        tags,
        params: exerciseParams,
        body: publishCodingExerciseRequestSchema,
        response: {
          200: jsonResponse("Exercise published", codingExerciseSchema),
          ...errors,
        },
      },
      preHandler: can("coding.manage"),
    },
    controller.publish,
  );
  app.delete(
    "/coding-exercises/:id",
    {
      schema: {
        operationId: "deleteCodingExercise",
        tags,
        params: exerciseParams,
        response: { 200: jsonResponse("Exercise deleted", success), ...errors },
      },
      preHandler: can("coding.manage"),
    },
    controller.remove,
  );
  app.post(
    "/coding-exercises/:id/restore",
    {
      schema: {
        operationId: "restoreCodingExercise",
        tags,
        summary: "Bring a deleted lab back, on the lectures it was on",
        params: exerciseParams,
        body: restoreCodingExerciseRequestSchema,
        response: {
          200: jsonResponse("Exercise restored", restoreResultSchema),
          ...errors,
        },
      },
      preHandler: can("coding.manage"),
    },
    controller.restore,
  );

  app.patch(
    "/coding-assignments/:assignmentId/placement",
    {
      schema: {
        operationId: "updateCodingAssignmentPlacement",
        tags,
        summary: "Show a lab in the lesson's lab list, or only in its notes",
        params: assignmentParams,
        body: updateCodingAssignmentPlacementRequestSchema,
        response: {
          200: jsonResponse("Placement saved", codingAssignmentSchema),
          ...errors,
        },
      },
      preHandler: can("coding.manage"),
    },
    controller.updatePlacement,
  );

  app.get(
    "/practice/me",
    {
      schema: {
        operationId: "getMyPracticeStats",
        tags,
        summary: "My practice: solved, streak, calendar (one course or all)",
        querystring: z.object({ courseId: z.uuid().optional() }),
        response: {
          200: jsonResponse("My practice stats", codingPracticeStatsSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.stats,
  );
  app.get(
    "/practice/courses",
    {
      schema: {
        operationId: "listMyPracticeCourses",
        tags,
        summary: "My courses that have practice, with progress",
        response: {
          200: jsonResponse(
            "My practice courses",
            practiceCoursesResponseSchema,
          ),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.practiceCourses,
  );
  app.get(
    "/courses/:courseId/practice",
    {
      schema: {
        operationId: "listCoursePractice",
        tags,
        params: courseParams,
        response: {
          200: jsonResponse(
            "The course's practice exercises",
            lecturePracticeResponseSchema,
          ),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.coursePractice,
  );
  app.get(
    "/courses/:courseId/lessons/:lessonId/practice",
    {
      schema: {
        operationId: "listLecturePractice",
        tags,
        params: lessonParams,
        response: {
          200: jsonResponse(
            "The lecture's practice exercises",
            lecturePracticeResponseSchema,
          ),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.lecturePractice,
  );
  app.get(
    "/coding-assignments/:assignmentId",
    {
      onSend: answerNotModified,
      schema: {
        operationId: "getCodingPractice",
        tags,
        params: assignmentParams,
        // Staff: the newest version, published or not, as a preview.
        querystring: z.object({
          preview: z.enum(["1"]).optional(),
          timeZone: deviceTimeZoneSchema,
        }),
        response: {
          200: jsonResponse("One practice exercise", codingLessonSchema),
          ...errors,
        },
      },
      // The extension's token reads the lab too.
      preHandler: [
        auth.middleware.authenticate,
        auth.middleware.requireUserOrEditor,
        shared.activityCredit.rememberTimeZone,
      ],
    },
    controller.getPractice,
  );
  app.get(
    "/coding-assignments/:assignmentId/hints",
    {
      schema: {
        operationId: "getCodingHints",
        tags,
        summary: "The hints open to the learner now",
        params: assignmentParams,
        response: {
          200: jsonResponse("The hints", codingHintsResponseSchema),
          ...errors,
        },
      },
      preHandler: [
        auth.middleware.authenticate,
        auth.middleware.requireUserOrEditor,
      ],
    },
    controller.hints,
  );
  app.put(
    "/coding-assignments/:assignmentId/draft",
    {
      // The page keeps the draft on the device and sends it again.
      config: {
        shedUnderLoad: true,
        rateLimit: perUser(CODING_LIMITS.draftSavesPerMinute, "1 minute"),
      },
      schema: {
        operationId: "saveCodingDraft",
        tags,
        params: assignmentParams,
        body: saveCodingDraftRequestSchema,
        response: {
          200: jsonResponse("Draft saved", saveCodingDraftResponseSchema),
          ...errors,
        },
      },
      // The extension's token saves drafts too; everything else needs a cookie.
      preHandler: [
        auth.middleware.authenticate,
        auth.middleware.requireUserOrEditor,
      ],
    },
    controller.saveDraft,
  );
  app.post(
    "/coding-assignments/:assignmentId/submissions",
    {
      config: {
        rateLimit: {
          ...perUser(CODING_LIMITS.submitsPerHour, "1 hour"),
          ...submitLimit,
        },
      },
      schema: {
        operationId: "submitCodingExercise",
        tags,
        params: assignmentParams,
        body: submitCodingRequestSchema,
        response: {
          200: jsonResponse(
            "Submission recorded",
            submitCodingWebsiteResponseSchema,
          ),
          ...errors,
        },
      },
      // The extension's token sends its result too.
      preHandler: [
        auth.middleware.authenticate,
        auth.middleware.requireUserOrEditor,
      ],
    },
    controller.submit,
  );
  app.get(
    "/coding-assignments/:assignmentId/submissions",
    {
      onSend: answerNotModified,
      schema: {
        operationId: "listMyCodingSubmissions",
        tags,
        params: assignmentParams,
        querystring: codingSubmissionsQuerySchema,
        response: {
          200: jsonResponse("My submissions", codingSubmissionsResponseSchema),
          ...errors,
        },
      },
      // The extension's token reads its own attempts too.
      preHandler: [
        auth.middleware.authenticate,
        auth.middleware.requireUserOrEditor,
      ],
    },
    controller.listSubmissions,
  );
  app.post(
    "/coding-assignments/:assignmentId/attempts",
    {
      // Over Fastify's 1 MB default: a sealed 128 KB attempt can be larger.
      bodyLimit: ATTEMPT_REQUEST_MAX_BYTES,
      config: {
        rateLimit: perUser(CODING_LIMITS.attemptsPerHour, "1 hour"),
      },
      schema: {
        operationId: "sendCodingAttempt",
        tags,
        summary: "Send a lab attempt sealed by the VS Code extension",
        description:
          "The server opens the attempt, re-runs the code, and counts only its own verdict. Sending the same attempt id again answers the first one.",
        params: assignmentParams,
        body: sendAttemptRequestSchema,
        response: {
          200: jsonResponse("Attempt recorded", submitCodingResponseSchema),
          ...errors,
          503: errorResponse("Sending attempts is not set up"),
        },
      },
      preHandler: [
        auth.middleware.authenticate,
        auth.middleware.requireUserOrEditor,
      ],
    },
    controller.sendAttempt,
  );
  app.get(
    "/coding-assignments/:assignmentId/attempts/:attemptId",
    {
      schema: {
        operationId: "getCodingAttempt",
        tags,
        summary: "One of my lab attempts, with the server's check",
        params: attemptParams,
        response: {
          200: jsonResponse("The attempt", submitCodingResponseSchema),
          ...errors,
        },
      },
      preHandler: [
        auth.middleware.authenticate,
        auth.middleware.requireUserOrEditor,
      ],
    },
    controller.getAttempt,
  );
  app.get(
    "/coding-attempts/sealing-key",
    {
      schema: {
        operationId: "getCodingSealingKey",
        tags,
        summary: "The public key the extension seals lab attempts to",
        response: {
          200: jsonResponse("The key", sealingKeyResponseSchema),
          ...errors,
          503: errorResponse("Sending attempts is not set up"),
        },
      },
      preHandler: [
        auth.middleware.authenticate,
        auth.middleware.requireUserOrEditor,
      ],
    },
    controller.sealingKey,
  );
  app.post(
    "/coding-assignments/:assignmentId/solution",
    {
      config: { rateLimit: perUser(10, "1 minute") },
      schema: {
        operationId: "getCodingSolution",
        tags,
        params: assignmentParams,
        querystring: z.object({ preview: z.enum(["1"]).optional() }),
        response: {
          200: jsonResponse("Solution", codingSolutionResponseSchema),
          ...errors,
        },
      },
      // The extension's token reads the answer too.
      preHandler: [
        auth.middleware.authenticate,
        auth.middleware.requireUserOrEditor,
      ],
    },
    controller.solution,
  );

  app.get(
    "/coding-assignments/:assignmentId/analytics",
    {
      schema: {
        operationId: "getCodingAssignmentAnalytics",
        tags,
        params: assignmentParams,
        response: {
          200: jsonResponse("Results", codingAssignmentAnalyticsSchema),
          ...errors,
        },
      },
      preHandler: can("submission.read"),
    },
    controller.analytics,
  );
  app.get(
    "/coding-assignments/:assignmentId/students/:studentId/submissions",
    {
      schema: {
        operationId: "getLearnerCodingSubmissions",
        tags,
        params: z.object({ assignmentId: z.uuid(), studentId: z.uuid() }),
        response: {
          200: jsonResponse(
            "A learner's submissions",
            codingSubmissionsResponseSchema,
          ),
          ...errors,
        },
      },
      preHandler: can("submission.read"),
    },
    controller.learnerSubmissions,
  );
};

export default codingPracticeRoutes;
