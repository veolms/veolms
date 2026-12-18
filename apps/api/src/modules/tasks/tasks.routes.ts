import { normalizeIP } from "@fastify/rate-limit";
import {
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

import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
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
  const { signedIn } = createPermissionPreHandlers(options.database);
  const service = createTasksService({ database: options.database });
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
