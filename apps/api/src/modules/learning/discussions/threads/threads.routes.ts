import { z } from "zod";
import {
  createLearningThreadRequestSchema,
  createQuestionThreadRequestSchema,
  discussionsWorkspaceResponseSchema,
  learningThreadEditResponseSchema,
  learningThreadSchema,
  learningThreadsListResponseSchema,
  listLearningThreadsQuerySchema,
  listQuestionThreadsQuerySchema,
  publicPopularDiscussionsResponseSchema,
  questionThreadsListResponseSchema,
  updateLearningThreadRequestSchema,
} from "@veolms/contracts";
import { errorResponse } from "../../../../lib/errors.ts";
import { jsonResponse } from "../../../../lib/responses.ts";
import type { RoutePlugin } from "../../../../lib/route-plugin.ts";
import { createRouteDiscussionAccess } from "../shared/question-discussion-access.ts";
import { createDiscussionPermissions } from "../shared/discussion.permissions.ts";
import { createAttachmentsRepository } from "../attachments/attachments.repository.ts";
import { createBookmarksRepository } from "../bookmarks/bookmarks.repository.ts";
import { refuseEditorWithoutLab } from "../shared/editor-lab-posts.ts";
import { createAccessService } from "../../../access/index.ts";
import { createPracticeAccess } from "../../../coding-practice/learner/learner.service.ts";
import { createCourseService } from "../../../courses/course/course.service.ts";
import { createThreadsController } from "./threads.controller.ts";
import { createThreadsRepository } from "./threads.repository.ts";
import { createThreadsService } from "./threads.service.ts";
import {
  perAccount,
  perAccountWhenSearching,
} from "../../../../lib/rate-limits.ts";

const threadsRoutes: RoutePlugin = async (app, options) => {
  const permissions = createDiscussionPermissions(options);
  const repository = createThreadsRepository();
  const attachmentsRepository = createAttachmentsRepository();
  const bookmarksRepository = createBookmarksRepository();
  const { requireLabAccess } = createPracticeAccess({
    database: options.database,
    courseService: createCourseService({
      database: options.database,
      services: options.services,
    }),
    accessService: createAccessService(),
  });
  const service = createThreadsService(
    repository,
    attachmentsRepository,
    createRouteDiscussionAccess(options),
    bookmarksRepository,
    undefined,
    options.services.storage,
    requireLabAccess,
  );
  const controller = createThreadsController({
    database: options.database,
    service,
  });

  // 1. GET /courses/:courseId/lessons/:lessonId/threads - List threads for lesson
  app.get(
    "/courses/:courseId/lessons/:lessonId/threads",
    {
      // The extension's token reads one lab's posts here.
      preValidation: [
        permissions.middleware.authenticate,
        refuseEditorWithoutLab,
        permissions.middleware.requireUserOrEditor,
      ],
      schema: {
        operationId: "listLessonThreads",
        tags: ["Learning Discussions"],
        summary: "List comments or Q&A questions for a lesson",
        params: z.object({
          courseId: z.uuid(),
          lessonId: z.uuid(),
        }),
        querystring: listLearningThreadsQuerySchema,
        response: {
          200: jsonResponse(
            "List of discussion threads for lesson",
            learningThreadsListResponseSchema,
          ),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden - No course access"),
          404: errorResponse("Lesson or course not found"),
        },
      },
    },
    controller.listLessonThreads,
  );

  // 2. POST /courses/:courseId/lessons/:lessonId/threads - Create thread for lesson
  app.post(
    "/courses/:courseId/lessons/:lessonId/threads",
    {
      config: { rateLimit: perAccount(20, "1 minute") },
      // The extension's token asks a question on the lesson too, and comments
      // on a lab.
      preHandler: [
        permissions.middleware.authenticate,
        permissions.middleware.requireUserOrEditor,
      ],
      schema: {
        operationId: "createLessonThread",
        tags: ["Learning Discussions"],
        summary: "Start a comment or Q&A question on a lesson",
        params: z.object({
          courseId: z.uuid(),
          lessonId: z.uuid(),
        }),
        body: createLearningThreadRequestSchema,
        response: {
          201: jsonResponse("Thread created", learningThreadSchema),
          400: errorResponse("Invalid input"),
          401: errorResponse("Unauthorized"),
          403: errorResponse(
            "Forbidden - No course access or participation suspended",
          ),
          409: errorResponse(
            "An old extension on a challenge's course: the question goes to the problem",
          ),
        },
      },
    },
    controller.createLessonThread,
  );

  // Posts about one coding question, read by the question's own rule.
  app.get(
    "/coding-assignments/:assignmentId/threads",
    {
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "listCodingQuestionThreads",
        tags: ["Learning Discussions"],
        summary: "List the posts about a coding question",
        params: z.object({ assignmentId: z.uuid() }),
        querystring: listQuestionThreadsQuerySchema,
        response: {
          200: jsonResponse(
            "What the viewer may read about the question",
            questionThreadsListResponseSchema,
          ),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden - No course access"),
          404: errorResponse("Question not found"),
        },
      },
    },
    controller.listQuestionThreads,
  );

  app.post(
    "/coding-assignments/:assignmentId/threads",
    {
      config: { rateLimit: perAccount(20, "1 minute") },
      // The extension's "Ask about this check" posts here too.
      preHandler: [
        permissions.middleware.authenticate,
        permissions.middleware.requireUserOrEditor,
      ],
      schema: {
        operationId: "createCodingQuestionThread",
        tags: ["Learning Discussions"],
        summary: "Post about a coding question",
        params: z.object({ assignmentId: z.uuid() }),
        body: createQuestionThreadRequestSchema,
        response: {
          201: jsonResponse("Thread created", learningThreadSchema),
          400: errorResponse("Invalid input"),
          401: errorResponse("Unauthorized"),
          403: errorResponse(
            "Forbidden - No course access or participation suspended",
          ),
          404: errorResponse("Question not found"),
          409: errorResponse("Posts about this question are closed"),
        },
      },
    },
    controller.createQuestionThread,
  );

  // 3. GET /threads - Hub search across discussions and Q&A
  app.get(
    "/threads",
    {
      config: {
        rateLimit: perAccountWhenSearching(60, "1 minute", ["search"]),
      },
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "listHubThreads",
        tags: ["Learning Discussions"],
        summary: "Global/course search across discussion threads",
        querystring: listLearningThreadsQuerySchema,
        response: {
          200: jsonResponse(
            "List of filtered threads",
            learningThreadsListResponseSchema,
          ),
          401: errorResponse("Unauthorized"),
        },
      },
    },
    controller.listHubThreads,
  );

  // 3b. GET /discussions/workspace - Unified discussions workspace feed
  app.get(
    "/discussions/workspace",
    {
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "getDiscussionsWorkspace",
        tags: ["Learning Discussions"],
        summary:
          "Unified discussions workspace feed with filtered threads, activity stats, mentions, and available courses",
        querystring: listLearningThreadsQuerySchema,
        response: {
          200: jsonResponse(
            "Unified discussions workspace feed",
            discussionsWorkspaceResponseSchema,
          ),
          401: errorResponse("Unauthorized"),
        },
      },
    },
    controller.getDiscussionsWorkspace,
  );

  // 3c. GET /discussions/popular - Public Home discussion preview
  app.get(
    "/discussions/popular",
    {
      schema: {
        operationId: "getPublicPopularDiscussions",
        tags: ["Learning Discussions"],
        summary: "List public discussions ranked by engagement",
        response: {
          200: jsonResponse(
            "Public discussion previews for Home discovery",
            publicPopularDiscussionsResponseSchema,
          ),
        },
      },
    },
    controller.listPublicPopularDiscussions,
  );

  // 6. GET /threads/:threadId - Get thread details
  app.get(
    "/threads/:threadId",
    {
      preHandler: permissions.optionalAuthenticated,
      schema: {
        operationId: "getLearningThread",
        tags: ["Learning Discussions"],
        summary: "Get a specific discussion thread with details",
        params: z.object({ threadId: z.uuid() }),
        response: {
          200: jsonResponse("Thread details", learningThreadSchema),
          401: errorResponse("Unauthorized"),
          404: errorResponse("Thread not found"),
        },
      },
    },
    controller.getThread,
  );

  // 7. PATCH /threads/:threadId - Update thread
  app.patch(
    "/threads/:threadId",
    {
      config: { rateLimit: perAccount(30, "1 minute") },
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "updateLearningThread",
        tags: ["Learning Discussions"],
        summary: "Update thread content (Author only)",
        params: z.object({ threadId: z.uuid() }),
        body: updateLearningThreadRequestSchema,
        response: {
          200: jsonResponse("Thread updated", learningThreadEditResponseSchema),
          400: errorResponse("Cannot edit locked thread"),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden - Author only"),
          404: errorResponse("Thread not found"),
        },
      },
    },
    controller.updateThread,
  );

  // 8. DELETE /threads/:threadId - Soft delete thread
  app.delete(
    "/threads/:threadId",
    {
      config: { rateLimit: perAccount(30, "1 minute") },
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "deleteLearningThread",
        tags: ["Learning Discussions"],
        summary: "Soft delete a thread (Author or Moderator)",
        params: z.object({ threadId: z.uuid() }),
        response: {
          200: jsonResponse(
            "Thread deleted",
            z.object({ message: z.string() }),
          ),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
          404: errorResponse("Thread not found"),
        },
      },
    },
    controller.deleteThread,
  );
};

export default threadsRoutes;
