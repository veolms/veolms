import type { FastifyRequest } from "fastify";
import { z } from "zod";
import {
  assignQuizRequestSchema,
  bulkQuizAnswersRequestSchema,
  courseQuizAnalyticsSchema,
  courseQuizAssignmentsResponseSchema,
  createQuizQuestionRequestSchema,
  createQuizRequestSchema,
  createQuizWithQuestionsRequestSchema,
  handInQuizCopyRequestSchema,
  learnerQuizAttemptSchema,
  myQuizAssignmentsResponseSchema,
  publishQuizRequestSchema,
  quizAnalyticsSchema,
  quizAnswerSyncResponseSchema,
  quizCopySchema,
  quizCoursePricingSchema,
  quizDeleteResponseSchema,
  quizHistoryQuerySchema,
  quizHistoryResponseSchema,
  quizPricingPreviewResponseSchema,
  quizResultSchema,
  submitQuizAttemptRequestSchema,
  quizAssignmentSchema,
  quizSchema,
  quizSubmissionQuerySchema,
  quizSubmissionSchema,
  quizSummarySchema,
  restoreQuizRequestSchema,
  restoreResultSchema,
  setQuizCoursePricingRequestSchema,
  setQuizStatusRequestSchema,
  staffQuizListQuerySchema,
  staffQuizListSchema,
  studentQuizReportSchema,
  updateQuizAssignmentRequestSchema,
  updateQuizQuestionRequestSchema,
  updateQuizRequestSchema,
  type Permission,
  type RestoreQuizRequest,
} from "@veolms/contracts";
import { createAuthContext } from "../auth/shared/auth.context.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createCourseService } from "../courses/course/course.service.ts";
import { createAccessService } from "../access/access.service.ts";
import { createPricingService } from "../commerce/pricing/pricing.service.ts";
import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createAuthoringService } from "./authoring/authoring.service.ts";
import { createAssignmentService } from "./assignments/assignment.service.ts";
import { createAttemptService } from "./attempts/attempt.service.ts";
import { createAnalyticsService } from "./analytics/analytics.service.ts";
import { createOverviewService } from "./analytics/overview.service.ts";
import { createQuizController } from "./quizzes.controller.ts";

const idParam = (name: string) => z.object({ [name]: z.uuid() });

/**
 * A quiz restore needs the delete's permission, and Assign's for the
 * lessons it attaches the quiz to again (each lesson's course is checked by
 * the service, as Assign checks it).
 */
function restoreQuizPermissions(request: FastifyRequest): Permission[] {
  const body = request.body as RestoreQuizRequest | undefined;
  return body?.assignments?.length
    ? ["quiz.delete", "quiz.settings.update"]
    : ["quiz.delete"];
}

const quizRoutes: RoutePlugin = async (app, options) => {
  const auth = createAuthContext(options);
  const courseService = createCourseService({
    database: options.database,
    services: options.services,
  });
  const pricingService = createPricingService({ database: options.database });
  const shared = {
    database: options.database,
    getAcademyId: async () =>
      (await auth.setupService.getAcademy())?.id ?? null,
    authService: auth.authService,
    courseService,
    accessService: createAccessService(),
    staticPages: options.services.courseStaticPages,
  };
  const controller = createQuizController({
    authoring: createAuthoringService(shared),
    assignments: createAssignmentService(shared),
    attempts: createAttemptService(shared),
    analytics: createAnalyticsService(shared),
    overview: createOverviewService(shared),
    pricingService,
  });
  // Quiz ids are not course ids, so these check the permission
  // platform-wide; the quiz services still limit authors to their own.
  const { requires, signedIn, guard } = createPermissionPreHandlers(
    options.database,
  );
  const can = (permission: Permission) => requires(permission, "platform");
  // The extension's token takes quizzes too.
  const learner = [
    auth.middleware.authenticate,
    auth.middleware.requireUserOrEditor,
  ];
  const errors = {
    400: errorResponse("Invalid request"),
    401: errorResponse("Authentication required"),
    403: errorResponse("Forbidden"),
    404: errorResponse("Not found"),
    409: errorResponse("Conflict"),
  };

  app.post(
    "/quizzes",
    {
      schema: {
        operationId: "createQuiz",
        tags: ["Quizzes"],
        body: createQuizRequestSchema,
        response: { 201: jsonResponse("Quiz created", quizSchema), ...errors },
      },
      preHandler: can("quiz.create"),
    },
    controller.create,
  );
  app.post(
    "/quizzes/complete",
    {
      schema: {
        operationId: "createQuizWithQuestions",
        tags: ["Quizzes"],
        body: createQuizWithQuestionsRequestSchema,
        response: {
          201: jsonResponse("Quiz created", quizSchema),
          ...errors,
        },
      },
      preHandler: can("quiz.create"),
    },
    controller.createWithQuestions,
  );
  app.get(
    "/quizzes/overview",
    {
      schema: {
        operationId: "listStaffQuizzes",
        tags: ["Quizzes"],
        querystring: staffQuizListQuerySchema,
        response: {
          200: jsonResponse("Quizzes with results", staffQuizListSchema),
          ...errors,
        },
      },
      preHandler: can("quiz.read"),
    },
    controller.overview,
  );
  app.get(
    "/quizzes/mine",
    {
      schema: {
        operationId: "listMyQuizzes",
        tags: ["Quizzes"],
        response: {
          200: jsonResponse("Quizzes", z.array(quizSummarySchema)),
          ...errors,
        },
      },
      preHandler: can("quiz.read"),
    },
    controller.listMine,
  );
  app.get(
    "/quizzes/:id",
    {
      schema: {
        operationId: "getQuiz",
        tags: ["Quizzes"],
        params: idParam("id"),
        response: { 200: jsonResponse("Quiz", quizSchema), ...errors },
      },
      preHandler: can("quiz.read"),
    },
    controller.get,
  );
  app.patch(
    "/quizzes/:id",
    {
      schema: {
        operationId: "updateQuiz",
        tags: ["Quizzes"],
        params: idParam("id"),
        body: updateQuizRequestSchema,
        response: { 200: jsonResponse("Quiz updated", quizSchema), ...errors },
      },
      preHandler: can("quiz.settings.update"),
    },
    controller.update,
  );
  app.delete(
    "/quizzes/:id",
    {
      schema: {
        operationId: "deleteQuiz",
        tags: ["Quizzes"],
        params: idParam("id"),
        response: {
          200: jsonResponse("Quiz deleted", quizDeleteResponseSchema),
          ...errors,
        },
      },
      preHandler: can("quiz.delete"),
    },
    controller.deleteQuiz,
  );
  app.post(
    "/quizzes/:id/restore",
    {
      schema: {
        operationId: "restoreQuiz",
        tags: ["Quizzes"],
        summary: "Bring back a deleted quiz",
        description:
          "Brings the quiz back, shown to learners or hidden as it was, and attaches it again to the lessons sent, as Assign attaches it, without a new notice to learners. A quiz that is not deleted is left as it is.",
        params: idParam("id"),
        body: restoreQuizRequestSchema,
        response: {
          200: jsonResponse("Restored", restoreResultSchema),
          ...errors,
        },
      },
      preHandler: [
        ...signedIn,
        guard.authorizeEach(restoreQuizPermissions, "platform"),
      ],
    },
    controller.restoreQuiz,
  );
  app.post(
    "/quizzes/:id/questions",
    {
      schema: {
        operationId: "addQuizQuestion",
        tags: ["Quizzes"],
        params: idParam("id"),
        body: createQuizQuestionRequestSchema,
        response: {
          200: jsonResponse("Question added", quizSchema),
          ...errors,
        },
      },
      preHandler: can("quiz.questions.manage"),
    },
    controller.addQuestion,
  );
  app.patch(
    "/quizzes/:id/questions/:questionId",
    {
      schema: {
        operationId: "updateQuizQuestion",
        tags: ["Quizzes"],
        params: z.object({ id: z.uuid(), questionId: z.uuid() }),
        body: updateQuizQuestionRequestSchema,
        response: {
          200: jsonResponse("Question updated", quizSchema),
          ...errors,
        },
      },
      preHandler: can("quiz.questions.manage"),
    },
    controller.updateQuestion,
  );
  app.delete(
    "/quizzes/:id/questions/:questionId",
    {
      schema: {
        operationId: "deleteQuizQuestion",
        tags: ["Quizzes"],
        params: z.object({ id: z.uuid(), questionId: z.uuid() }),
        response: {
          200: jsonResponse("Question deleted", quizDeleteResponseSchema),
          ...errors,
        },
      },
      preHandler: can("quiz.questions.manage"),
    },
    controller.deleteQuestion,
  );
  app.post(
    "/quizzes/:id/questions/:questionId/restore",
    {
      schema: {
        operationId: "restoreQuizQuestion",
        tags: ["Quizzes"],
        summary: "Bring back a deleted question",
        description:
          "Brings back a question deleted from the quiz's draft, by the id the delete was sent. Refused once that draft is published (PUBLISHED_SINCE) or while the quiz is deleted (PARENT_DELETED). A question that is not deleted is left as it is.",
        params: z.object({ id: z.uuid(), questionId: z.uuid() }),
        response: {
          200: jsonResponse("Restored", restoreResultSchema),
          ...errors,
        },
      },
      preHandler: can("quiz.questions.manage"),
    },
    controller.restoreQuestion,
  );
  app.post(
    "/quizzes/:id/publish",
    {
      schema: {
        operationId: "publishQuiz",
        tags: ["Quizzes"],
        params: idParam("id"),
        body: publishQuizRequestSchema,
        response: {
          200: jsonResponse("Quiz published", quizSchema),
          ...errors,
        },
      },
      preHandler: can("quiz.publish"),
    },
    controller.publish,
  );
  // Draft (hidden from learners) or published (shown), wherever attached.
  app.patch(
    "/quizzes/:id/status",
    {
      schema: {
        operationId: "setQuizStatus",
        tags: ["Quizzes"],
        params: idParam("id"),
        body: setQuizStatusRequestSchema,
        response: {
          200: jsonResponse("Quiz status set", quizSchema),
          ...errors,
        },
      },
      preHandler: can("quiz.publish"),
    },
    controller.setStatus,
  );
  app.post(
    "/courses/:courseId/lessons/:lessonId/quiz-assignment",
    {
      schema: {
        operationId: "assignQuiz",
        tags: ["Quizzes"],
        params: z.object({ courseId: z.uuid(), lessonId: z.uuid() }),
        body: assignQuizRequestSchema,
        response: {
          201: jsonResponse("Quiz assigned", quizAssignmentSchema),
          ...errors,
        },
      },
      preHandler: can("quiz.settings.update"),
    },
    controller.assign,
  );
  app.get(
    "/courses/:courseId/quiz-assignments",
    {
      schema: {
        operationId: "listCourseQuizAssignments",
        tags: ["Quizzes"],
        params: idParam("courseId"),
        response: {
          200: jsonResponse(
            "Quiz assignments",
            courseQuizAssignmentsResponseSchema,
          ),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.listCourseAssignments,
  );
  app.get(
    "/courses/:courseId/quiz-assignments/:assignmentId/pricing-preview",
    {
      schema: {
        operationId: "getQuizPricingPreview",
        tags: ["Quizzes"],
        params: z.object({ courseId: z.uuid(), assignmentId: z.uuid() }),
        response: {
          200: jsonResponse(
            "Quiz pricing preview",
            quizPricingPreviewResponseSchema,
          ),
          ...errors,
        },
      },
      // Open to visitors, but a signed-in caller must be identified: without
      // `authenticate` the user was never loaded, so a student who had bought
      // the quiz pass was still told to buy it.
      preHandler: [
        auth.middleware.authenticate,
        auth.middleware.requireMfaVerifiedIfAuthenticated,
      ],
    },
    controller.getPricingPreview,
  );
  app.get(
    "/courses/:courseId/quiz-pricing",
    {
      schema: {
        operationId: "getQuizCoursePricing",
        tags: ["Quizzes"],
        params: z.object({ courseId: z.uuid() }),
        response: {
          200: jsonResponse("Quiz course pricing", quizCoursePricingSchema),
          ...errors,
        },
      },
      preHandler: can("quiz.settings.update"),
    },
    controller.getCoursePricing,
  );
  app.put(
    "/courses/:courseId/quiz-pricing",
    {
      schema: {
        operationId: "setQuizCoursePricing",
        tags: ["Quizzes"],
        params: z.object({ courseId: z.uuid() }),
        body: setQuizCoursePricingRequestSchema,
        response: {
          200: jsonResponse("Quiz course pricing", quizCoursePricingSchema),
          ...errors,
        },
      },
      preHandler: can("quiz.settings.update"),
    },
    controller.setPricing,
  );
  app.patch(
    "/quiz-assignments/:assignmentId",
    {
      schema: {
        operationId: "updateQuizAssignment",
        tags: ["Quizzes"],
        params: idParam("assignmentId"),
        body: updateQuizAssignmentRequestSchema,
        response: {
          200: jsonResponse("Quiz assignment updated", quizAssignmentSchema),
          ...errors,
        },
      },
      preHandler: can("quiz.settings.update"),
    },
    controller.updateAssignment,
  );
  app.delete(
    "/quiz-assignments/:assignmentId",
    {
      schema: {
        operationId: "deleteQuizAssignment",
        tags: ["Quizzes"],
        params: idParam("assignmentId"),
        response: {
          200: jsonResponse(
            "Quiz assignment deleted",
            quizDeleteResponseSchema,
          ),
          ...errors,
        },
      },
      preHandler: can("quiz.settings.update"),
    },
    controller.deleteAssignment,
  );
  app.get(
    "/me/quizzes",
    {
      schema: {
        operationId: "listMyQuizAssignments",
        tags: ["Quizzes"],
        response: {
          200: jsonResponse(
            "Assigned Quizzes",
            myQuizAssignmentsResponseSchema,
          ),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.listMineAssignments,
  );
  app.get(
    "/me/quizzes/history",
    {
      schema: {
        operationId: "listMyQuizHistory",
        tags: ["Quizzes"],
        querystring: quizHistoryQuerySchema,
        response: {
          200: jsonResponse("Quiz history", quizHistoryResponseSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.history,
  );
  app.post(
    "/quiz-assignments/:assignmentId/attempts",
    {
      schema: {
        operationId: "startQuizAttempt",
        tags: ["Quizzes"],
        params: idParam("assignmentId"),
        response: {
          201: jsonResponse("Quiz attempt started", learnerQuizAttemptSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.start,
  );
  app.get(
    "/quiz-assignments/:assignmentId/copy",
    {
      schema: {
        operationId: "getQuizCopy",
        tags: ["Quizzes"],
        params: idParam("assignmentId"),
        response: {
          200: jsonResponse("Quiz to take without internet", quizCopySchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.copy,
  );
  app.post(
    "/quiz-assignments/:assignmentId/offline-attempts",
    {
      schema: {
        operationId: "handInQuizCopy",
        tags: ["Quizzes"],
        params: idParam("assignmentId"),
        body: handInQuizCopyRequestSchema,
        response: {
          200: jsonResponse("Quiz submitted", quizResultSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.handInCopy,
  );
  app.get(
    "/quiz-attempts/:attemptId",
    {
      schema: {
        operationId: "getQuizAttempt",
        tags: ["Quizzes"],
        params: idParam("attemptId"),
        response: {
          200: jsonResponse("Quiz attempt", learnerQuizAttemptSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.getAttempt,
  );
  app.put(
    "/quiz-attempts/:attemptId/answers",
    {
      schema: {
        operationId: "saveQuizAnswers",
        tags: ["Quizzes"],
        params: idParam("attemptId"),
        body: bulkQuizAnswersRequestSchema,
        response: {
          200: jsonResponse("Answers saved", quizAnswerSyncResponseSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.saveAnswers,
  );
  app.post(
    "/quiz-attempts/:attemptId/submit",
    {
      schema: {
        operationId: "submitQuizAttempt",
        tags: ["Quizzes"],
        params: idParam("attemptId"),
        body: submitQuizAttemptRequestSchema,
        response: {
          200: jsonResponse("Quiz submitted", quizResultSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.submit,
  );
  app.get(
    "/quiz-attempts/:attemptId/result",
    {
      schema: {
        operationId: "getQuizResult",
        tags: ["Quizzes"],
        params: idParam("attemptId"),
        response: {
          200: jsonResponse("Quiz result", quizResultSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.result,
  );
  app.get(
    "/quiz-assignments/:assignmentId/analytics",
    {
      schema: {
        operationId: "getQuizAnalytics",
        tags: ["Quizzes"],
        params: idParam("assignmentId"),
        response: {
          200: jsonResponse("Quiz analytics", quizAnalyticsSchema),
          ...errors,
        },
      },
      preHandler: can("submission.read"),
    },
    controller.assignmentAnalytics,
  );
  app.get(
    "/quiz-assignments/:assignmentId/students/:studentId/submission",
    {
      schema: {
        operationId: "getQuizSubmission",
        tags: ["Quizzes"],
        params: z.object({ assignmentId: z.uuid(), studentId: z.uuid() }),
        querystring: quizSubmissionQuerySchema,
        response: {
          200: jsonResponse("Quiz submission", quizSubmissionSchema),
          ...errors,
        },
      },
      preHandler: can("submission.read"),
    },
    controller.submission,
  );
  app.get(
    "/courses/:courseId/quiz-analytics",
    {
      schema: {
        operationId: "getCourseQuizAnalytics",
        tags: ["Quizzes"],
        params: idParam("courseId"),
        response: {
          200: jsonResponse("Course Quiz analytics", courseQuizAnalyticsSchema),
          ...errors,
        },
      },
      preHandler: can("submission.read"),
    },
    controller.courseAnalytics,
  );
  app.get(
    "/students/:studentId/quiz-report",
    {
      schema: {
        operationId: "getStudentQuizReport",
        tags: ["Quizzes"],
        params: idParam("studentId"),
        response: {
          200: jsonResponse("Student Quiz report", studentQuizReportSchema),
          ...errors,
        },
      },
      preHandler: can("submission.read"),
    },
    controller.studentReport,
  );
};
export default quizRoutes;
