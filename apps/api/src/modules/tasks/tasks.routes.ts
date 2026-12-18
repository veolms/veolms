import fastifyMultipart from "@fastify/multipart";
import { normalizeIP } from "@fastify/rate-limit";
import {
  TASK_ATTACHMENT_MAX_BYTES,
  taskAttachmentParamsSchema,
  taskAttachmentSchema,
  taskFromMessageRequestSchema,
  taskCommentEditRequestSchema,
  taskCommentParamsSchema,
  taskCommentRequestSchema,
  taskCreateRequestSchema,
  taskDetailResponseSchema,
  taskForwardRequestSchema,
  taskListQuerySchema,
  taskListResponseSchema,
  taskParamsSchema,
  taskStatsQuerySchema,
  taskStatsResponseSchema,
  taskTeamQuerySchema,
  taskTeamResponseSchema,
  taskUpdateRequestSchema,
} from "@veolms/contracts";
import type { FastifyRequest } from "fastify";
import { z } from "zod";

import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { getChatRuntime } from "../chat/shared/chat.runtime.ts";
import { createTaskChatSync } from "./tasks.chat-sync.ts";
import { createTasksController } from "./tasks.controller.ts";
import { createTasksService } from "./tasks.service.ts";

function perUser(max: number, timeWindow: string) {
  return {
    max,
    timeWindow,
    hook: "preHandler",
    keyGenerator: (request: FastifyRequest) =>
      request.user?.id ?? normalizeIP(request.ip),
  } as const;
}

const tasksRoutes: RoutePlugin = async (app, options) => {
  await app.register(fastifyMultipart, {
    limits: { files: 1, fields: 4, fileSize: TASK_ATTACHMENT_MAX_BYTES },
  });

  const { signedIn } = createPermissionPreHandlers(options.database);
  const service = createTasksService({
    database: options.database,
    services: options.services,
    // Chat shows a task on its message and in a forward card.
    onChange: (change) =>
      createTaskChatSync(getChatRuntime(app, options.database)).changed(change),
  });
  const controller = createTasksController({ service });
  const tags = ["Tasks"];
  const detailResponse = (description: string) =>
    jsonResponse(description, taskDetailResponseSchema);

  app.post(
    "/tasks",
    {
      config: { rateLimit: perUser(60, "1 hour") },
      preHandler: [...signedIn],
      schema: {
        operationId: "createTask",
        tags,
        summary: "Make a task",
        body: taskCreateRequestSchema,
        response: {
          201: detailResponse("The new task."),
          400: errorResponse("Invalid task, day or assignee"),
          401: errorResponse("Authentication required"),
          403: errorResponse("Not on the team"),
        },
      },
    },
    controller.create,
  );

  app.post(
    "/tasks/from-message",
    {
      config: { rateLimit: perUser(60, "1 hour") },
      preHandler: [...signedIn],
      schema: {
        operationId: "createTaskFromMessage",
        tags,
        summary: "Make a task from a chat message, with its files",
        body: taskFromMessageRequestSchema,
        response: {
          200: detailResponse("The message already had a task."),
          201: detailResponse("The new task."),
          400: errorResponse("Invalid day or assignee, or a title is needed"),
          401: errorResponse("Authentication required"),
          403: errorResponse("Not on the team"),
          404: errorResponse("No such message in a chat you are in"),
        },
      },
    },
    controller.createFromMessage,
  );

  app.post(
    "/tasks/attachments",
    {
      config: { rateLimit: perUser(30, "1 minute") },
      preHandler: [...signedIn],
      schema: {
        operationId: "uploadTaskAttachment",
        tags,
        summary: "Upload a file to send with a task or comment",
        consumes: ["multipart/form-data"],
        response: {
          201: jsonResponse("The stored file.", taskAttachmentSchema),
          400: errorResponse("File is required"),
          401: errorResponse("Authentication required"),
          403: errorResponse("Not on the team, or no storage space left"),
          413: errorResponse("File is too large"),
          415: errorResponse("File type not supported"),
          429: errorResponse("Too many files"),
        },
      },
    },
    controller.uploadAttachment,
  );

  app.get(
    "/tasks/attachments/:attachmentId",
    {
      preHandler: signedIn,
      schema: {
        operationId: "getTaskAttachment",
        tags,
        summary: "Open a file on a task or comment",
        params: taskAttachmentParamsSchema,
      },
    },
    controller.openAttachment,
  );

  app.get(
    "/tasks",
    {
      preHandler: signedIn,
      schema: {
        operationId: "listTasks",
        tags,
        summary: "A page of tasks: yours, given by you, or the team's",
        querystring: taskListQuerySchema,
        response: {
          200: jsonResponse(
            "Tasks, with the cursor of the next page.",
            taskListResponseSchema,
          ),
          401: errorResponse("Authentication required"),
          403: errorResponse("The team's tasks need tasks.read"),
        },
      },
    },
    controller.list,
  );

  app.get(
    "/tasks/stats",
    {
      preHandler: signedIn,
      schema: {
        operationId: "getTaskStats",
        tags,
        summary: "Counts for the chips, and the team overview",
        querystring: taskStatsQuerySchema,
        response: {
          200: jsonResponse("Counts.", taskStatsResponseSchema),
          401: errorResponse("Authentication required"),
          403: errorResponse("The team's counts need tasks.read"),
        },
      },
    },
    controller.stats,
  );

  app.get(
    "/tasks/team",
    {
      preHandler: signedIn,
      schema: {
        operationId: "listTaskTeam",
        tags,
        summary: "The people a task can be given or forwarded to",
        querystring: taskTeamQuerySchema,
        response: {
          200: jsonResponse("People on the team.", taskTeamResponseSchema),
          401: errorResponse("Authentication required"),
          403: errorResponse("Not on the team"),
        },
      },
    },
    controller.team,
  );

  app.get(
    "/tasks/:taskId",
    {
      preHandler: signedIn,
      schema: {
        operationId: "getTask",
        tags,
        summary: "One task with its text, files, comments and timeline",
        params: taskParamsSchema,
        response: {
          200: detailResponse("The task."),
          401: errorResponse("Authentication required"),
          404: errorResponse("Not found, or not yours to see"),
        },
      },
    },
    controller.get,
  );

  app.patch(
    "/tasks/:taskId",
    {
      preHandler: signedIn,
      schema: {
        operationId: "updateTask",
        tags,
        summary:
          "Change a task's status, title, text, day, priority or (managers) assignee",
        params: taskParamsSchema,
        body: taskUpdateRequestSchema,
        response: {
          200: detailResponse("The task after the change."),
          400: errorResponse("Invalid change"),
          401: errorResponse("Authentication required"),
          403: errorResponse("Not allowed to change this task"),
          404: errorResponse("Not found, or not yours to see"),
        },
      },
    },
    controller.update,
  );

  app.delete(
    "/tasks/:taskId",
    {
      preHandler: signedIn,
      schema: {
        operationId: "deleteTask",
        tags,
        summary: "Delete a task (its maker, or a task manager)",
        params: taskParamsSchema,
        response: {
          204: z.undefined().describe("Deleted."),
          401: errorResponse("Authentication required"),
          403: errorResponse("Only its maker or a task manager can delete it"),
          404: errorResponse("Not found, or not yours to see"),
        },
      },
    },
    controller.remove,
  );

  app.post(
    "/tasks/:taskId/forward",
    {
      preHandler: signedIn,
      schema: {
        operationId: "forwardTask",
        tags,
        summary: "Forward a task to someone on the team",
        params: taskParamsSchema,
        body: taskForwardRequestSchema,
        response: {
          200: detailResponse("The task, now with the new assignee."),
          400: errorResponse("Not on the team, or already theirs"),
          401: errorResponse("Authentication required"),
          403: errorResponse(
            "Only a task manager, or its owner, can forward it",
          ),
          404: errorResponse("Not found, or not yours to see"),
        },
      },
    },
    controller.forward,
  );

  app.post(
    "/tasks/:taskId/comments",
    {
      config: { rateLimit: perUser(120, "10 minutes") },
      preHandler: [...signedIn],
      schema: {
        operationId: "addTaskComment",
        tags,
        summary: "Comment on a task",
        params: taskParamsSchema,
        body: taskCommentRequestSchema,
        response: {
          201: detailResponse("The task with the new comment."),
          401: errorResponse("Authentication required"),
          404: errorResponse("Not found, or not yours to see"),
          429: errorResponse("Too many comments"),
        },
      },
    },
    controller.addComment,
  );

  app.patch(
    "/tasks/:taskId/comments/:commentId",
    {
      preHandler: signedIn,
      schema: {
        operationId: "editTaskComment",
        tags,
        summary: "Edit a comment (its author, or a task manager)",
        params: taskCommentParamsSchema,
        body: taskCommentEditRequestSchema,
        response: {
          200: detailResponse("The task after the edit."),
          401: errorResponse("Authentication required"),
          403: errorResponse("Not your comment"),
          404: errorResponse("Not found"),
        },
      },
    },
    controller.editComment,
  );

  app.delete(
    "/tasks/:taskId/comments/:commentId",
    {
      preHandler: signedIn,
      schema: {
        operationId: "deleteTaskComment",
        tags,
        summary: "Delete a comment (its author, or a task manager)",
        params: taskCommentParamsSchema,
        response: {
          200: detailResponse("The task after the delete."),
          401: errorResponse("Authentication required"),
          403: errorResponse("Not your comment"),
          404: errorResponse("Not found"),
        },
      },
    },
    controller.deleteComment,
  );
};

export default tasksRoutes;
