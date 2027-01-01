import { z } from "zod";
import {
  listReactionsQuerySchema,
  lockThreadRequestSchema,
  lockThreadResponseSchema,
  reactionsListResponseSchema,
  toggleBookmarkResponseSchema,
  toggleFollowResponseSchema,
  toggleLikeRequestSchema,
  toggleLikeResponseSchema,
  wantedStateRequestSchema,
  userAutocompleteQuerySchema,
  userAutocompleteResponseSchema,
  type ToggleLikeRequest,
} from "@veolms/contracts";
import { errorResponse } from "../../../../lib/errors.ts";
import { jsonResponse } from "../../../../lib/responses.ts";
import type { RoutePlugin } from "../../../../lib/route-plugin.ts";
import { createDiscussionPermissions } from "../shared/discussion.permissions.ts";
import { createRouteDiscussionAccess } from "../shared/question-discussion-access.ts";
import { editorOnLabThreadsOnly } from "../shared/editor-lab-posts.ts";
import { createNotesRepository } from "../notes/notes.repository.ts";
import { createRepliesRepository } from "../replies/replies.repository.ts";
import { createThreadsRepository } from "../threads/threads.repository.ts";
import { createEngagementsController } from "./engagements.controller.ts";
import { createEngagementsRepository } from "./engagements.repository.ts";
import { createEngagementsService } from "./engagements.service.ts";
import { perAccount } from "../../../../lib/rate-limits.ts";

const engagementsRoutes: RoutePlugin = async (app, options) => {
  const permissions = createDiscussionPermissions(options);
  const threadsRepo = createThreadsRepository();
  const repliesRepo = createRepliesRepository();
  const notesRepo = createNotesRepository();
  const engagementsRepo = createEngagementsRepository();
  const service = createEngagementsService({
    threadsRepo,
    repliesRepo,
    notesRepo,
    engagementsRepo,
    courseAccess: createRouteDiscussionAccess(options),
  });
  const controller = createEngagementsController({
    database: options.database,
    service,
  });

  // 1. POST /interactions/likes - Toggle like on thread, reply, or note
  app.post(
    "/interactions/likes",
    {
      config: { rateLimit: perAccount(120, "1 minute") },
      // The extension's token likes a lab's post, and nothing else.
      preHandler: [
        permissions.middleware.authenticate,
        permissions.middleware.requireUserOrEditor,
        editorOnLabThreadsOnly(options.database, (request) => {
          const { targetType, targetId } = request.body as ToggleLikeRequest;
          return targetType === "thread" ? targetId : null;
        }),
      ],
      schema: {
        operationId: "toggleLearningLike",
        tags: ["Learning Engagements"],
        summary: "Toggle like on a discussion thread, reply, or learning note",
        body: toggleLikeRequestSchema,
        response: {
          200: jsonResponse("Like state toggled", toggleLikeResponseSchema),
          401: errorResponse("Unauthorized"),
          404: errorResponse("Target resource not found"),
        },
      },
    },
    controller.toggleLike,
  );

  // 1b. GET /interactions/reactions - List reactions and who reacted
  app.get(
    "/interactions/reactions",
    {
      preHandler: permissions.optionalAuthenticated,
      schema: {
        operationId: "listLearningReactions",
        tags: ["Learning Engagements"],
        summary: "List reactions and who reacted to a thread, reply, or note",
        querystring: listReactionsQuerySchema,
        response: {
          200: jsonResponse(
            "List of reactions and who reacted",
            reactionsListResponseSchema,
          ),
          404: errorResponse("Target resource not found"),
        },
      },
    },
    controller.listReactions,
  );

  // 2. POST /threads/:threadId/bookmark - Toggle bookmark/saved
  app.post(
    "/threads/:threadId/bookmark",
    {
      config: { rateLimit: perAccount(120, "1 minute") },
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "toggleLearningBookmark",
        tags: ["Learning Engagements"],
        summary: "Save or unsave a discussion thread",
        params: z.object({ threadId: z.uuid() }),
        body: wantedStateRequestSchema,
        response: {
          200: jsonResponse(
            "Bookmark state toggled",
            toggleBookmarkResponseSchema,
          ),
          401: errorResponse("Unauthorized"),
          404: errorResponse("Discussion thread not found"),
        },
      },
    },
    controller.toggleBookmark,
  );

  // 2b. POST /notes/:noteId/bookmark - Toggle bookmark/saved for a note
  app.post(
    "/notes/:noteId/bookmark",
    {
      config: { rateLimit: perAccount(120, "1 minute") },
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "toggleNoteBookmark",
        tags: ["Learning Engagements"],
        summary: "Save or unsave a learning note",
        params: z.object({ noteId: z.uuid() }),
        body: wantedStateRequestSchema,
        response: {
          200: jsonResponse(
            "Bookmark state toggled",
            toggleBookmarkResponseSchema,
          ),
          401: errorResponse("Unauthorized"),
          404: errorResponse("Learning note not found"),
        },
      },
    },
    controller.toggleNoteBookmark,
  );

  // 3. POST /threads/:threadId/follow - Toggle follow
  app.post(
    "/threads/:threadId/follow",
    {
      config: { rateLimit: perAccount(120, "1 minute") },
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "toggleLearningFollow",
        tags: ["Learning Engagements"],
        summary: "Follow or unfollow updates for a discussion thread",
        params: z.object({ threadId: z.uuid() }),
        body: wantedStateRequestSchema,
        response: {
          200: jsonResponse("Follow state toggled", toggleFollowResponseSchema),
          401: errorResponse("Unauthorized"),
          404: errorResponse("Discussion thread not found"),
        },
      },
    },
    controller.toggleFollow,
  );

  // 4. POST /threads/:threadId/lock - Lock/unlock thread
  app.post(
    "/threads/:threadId/lock",
    {
      config: { rateLimit: perAccount(60, "1 minute") },
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "lockLearningThread",
        tags: ["Learning Engagements"],
        summary: "Lock or unlock a discussion thread",
        params: z.object({ threadId: z.uuid() }),
        body: lockThreadRequestSchema,
        response: {
          200: jsonResponse("Lock status updated", lockThreadResponseSchema),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden - Author or moderator only"),
          404: errorResponse("Discussion thread not found"),
        },
      },
    },
    controller.lockThread,
  );

  // 5. GET /interactions/users/autocomplete - Autocomplete users for @mentions
  app.get(
    "/interactions/users/autocomplete",
    {
      config: { rateLimit: perAccount(120, "1 minute") },
      preHandler: [...permissions.requireAuthenticated],
      schema: {
        operationId: "autocompleteUsersForMention",
        tags: ["Learning Engagements"],
        summary: "Search course participants for @mentions",
        querystring: userAutocompleteQuerySchema,
        response: {
          200: jsonResponse(
            "List of matching users",
            userAutocompleteResponseSchema,
          ),
          400: errorResponse("Query and courseId are required"),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden - No course access"),
          404: errorResponse("Course not found"),
        },
      },
    },
    controller.searchMentions,
  );
};

export default engagementsRoutes;
