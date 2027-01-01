import { z } from "zod";
import {
  acceptReplyRequestSchema,
  acceptReplyResponseSchema,
  createLearningReplyRequestSchema,
  learningRepliesListResponseSchema,
  learningReplyEditResponseSchema,
  learningReplySchema,
  listLearningRepliesQuerySchema,
  updateLearningReplyRequestSchema,
} from "@veolms/contracts";
import { errorResponse } from "../../../../lib/errors.ts";
import { jsonResponse } from "../../../../lib/responses.ts";
import type { RoutePlugin } from "../../../../lib/route-plugin.ts";
import { createRouteDiscussionAccess } from "../shared/question-discussion-access.ts";
import { createDiscussionPermissions } from "../shared/discussion.permissions.ts";
import { editorOnLabThreadsOnly } from "../shared/editor-lab-posts.ts";
import { createThreadsRepository } from "../threads/threads.repository.ts";
import { createRepliesController } from "./replies.controller.ts";
import { createRepliesRepository } from "./replies.repository.ts";
import { createRepliesService } from "./replies.service.ts";
import { perAccount } from "../../../../lib/rate-limits.ts";

const repliesRoutes: RoutePlugin = async (app, options) => {
  const permissions = createDiscussionPermissions(options);
  const threadsRepo = createThreadsRepository();
  const repliesRepo = createRepliesRepository();
  const service = createRepliesService({
    threadsRepo,
    repliesRepo,
    courseAccess: createRouteDiscussionAccess(options),
    storage: options.services.storage,
  });
  const controller = createRepliesController({
    database: options.database,
    service,
  });

  const labThreadOnly = editorOnLabThreadsOnly(
    options.database,
    (request) => (request.params as { threadId: string }).threadId,
  );

  // 1. GET /threads/:threadId/replies
  app.get(
    "/threads/:threadId/replies",
    {
      // The extension's token is known here as its user, on a lab's post.
      preHandler: [
        permissions.middleware.authenticate,
        permissions.middleware.adoptEditorBearer,
        permissions.middleware.requireMfaVerifiedIfAuthenticated,
        labThreadOnly,
      ],
      schema: {
        operationId: "listLearningReplies",
        tags: ["Learning Discussions"],
        summary: "List replies for a discussion thread or question",
        params: z.object({ threadId: z.uuid() }),
        querystring: listLearningRepliesQuerySchema,
        response: {
          200: jsonResponse(
            "List of replies",
            learningRepliesListResponseSchema,
          ),
          401: errorResponse("Unauthorized"),
          404: errorResponse("Discussion thread not found"),
        },
      },
    },
    controller.listReplies,
  );

  // 2. POST /threads/:threadId/replies
  app.post(
    "/threads/:threadId/replies",
    {
      config: { rateLimit: perAccount(30, "1 minute") },
      // The extension's token replies on a lab's post too.
      preHandler: [
        permissions.middleware.authenticate,
        permissions.middleware.requireUserOrEditor,
        labThreadOnly,
      ],
      schema: {
        operationId: "createLearningReply",
        tags: ["Learning Discussions"],
        summary: "Add a reply to a discussion or answer to a Q&A question",
        params: z.object({ threadId: z.uuid() }),
        body: createLearningReplyRequestSchema,
        response: {
          201: jsonResponse("Reply created", learningReplySchema),
          400: errorResponse("Invalid input or locked discussion"),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden - User participation suspended"),
          404: errorResponse("Discussion thread not found"),
        },
      },
    },
    controller.createReply,
  );

  // 3. PATCH /replies/:replyId
  app.patch(
    "/replies/:replyId",
    {
      config: { rateLimit: perAccount(30, "1 minute") },
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "updateLearningReply",
        tags: ["Learning Discussions"],
        summary: "Update a reply (Author only)",
        params: z.object({ replyId: z.uuid() }),
        body: updateLearningReplyRequestSchema,
        response: {
          200: jsonResponse("Reply updated", learningReplyEditResponseSchema),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden - Author only"),
          404: errorResponse("Reply not found"),
        },
      },
    },
    controller.updateReply,
  );

  // 4. DELETE /replies/:replyId
  app.delete(
    "/replies/:replyId",
    {
      config: { rateLimit: perAccount(30, "1 minute") },
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "deleteLearningReply",
        tags: ["Learning Discussions"],
        summary: "Soft delete a reply (Author or Moderator)",
        params: z.object({ replyId: z.uuid() }),
        response: {
          200: jsonResponse("Reply deleted", z.object({ message: z.string() })),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
          404: errorResponse("Reply not found"),
        },
      },
    },
    controller.deleteReply,
  );

  // 5. POST /replies/:replyId/accept - Mark or unmark this reply as accepted answer
  app.post(
    "/replies/:replyId/accept",
    {
      config: { rateLimit: perAccount(30, "1 minute") },
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "acceptLearningReply",
        tags: ["Learning Discussions"],
        summary:
          "Mark or unmark a reply as the accepted answer for a Q&A question",
        params: z.object({ replyId: z.uuid() }),
        body: acceptReplyRequestSchema,
        response: {
          200: jsonResponse(
            "Accepted reply status updated",
            acceptReplyResponseSchema,
          ),
          400: errorResponse("Not a question or invalid reply"),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden - Question author or moderator only"),
          404: errorResponse("Reply or thread not found"),
        },
      },
    },
    controller.acceptReply,
  );
};

export default repliesRoutes;
