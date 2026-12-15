import {
  chatMessageParamsSchema,
  chatMessageResponseSchema,
  chatRoomParamsSchema,
  chatTaskListQuerySchema,
  chatTaskListResponseSchema,
  chatTaskUpdateRequestSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../../authorization/index.ts";
import {
  chatTags as tags,
  perUser,
  requireChatEnabled,
} from "../shared/chat.http.ts";
import {
  createChatDirectLinks,
  withChatDirectLinks,
} from "../shared/chat.direct-links.ts";
import { getChatRuntime } from "../shared/chat.runtime.ts";
import { createTasksController } from "./tasks.controller.ts";
import { createTasksService } from "./tasks.service.ts";

const tasksRoutes: RoutePlugin = async (app, options) => {
  const { signedIn } = createPermissionPreHandlers(options.database);
  const runtime = getChatRuntime(app, options.database);
  // Answers carry CDN links for the person asking (chat.direct-links.ts).
  const controller = withChatDirectLinks(
    createTasksController({ service: createTasksService(runtime) }),
    createChatDirectLinks(runtime, options.services.storage),
  );
  const preHandler = [...signedIn, requireChatEnabled];
  const config = { rateLimit: perUser(60, "1 minute") };
  const common = {
    401: errorResponse("Authentication required"),
    403: errorResponse("Not allowed in this chat"),
    404: errorResponse("Chat or message not found"),
  };

  app.put(
    "/chat/rooms/:roomId/messages/:seq/task",
    {
      config,
      preHandler,
      schema: {
        operationId: "makeChatTask",
        tags,
        summary: "Make a message a task",
        params: chatMessageParamsSchema,
        response: {
          200: jsonResponse("The message", chatMessageResponseSchema),
          ...common,
        },
      },
    },
    controller.make,
  );

  app.delete(
    "/chat/rooms/:roomId/messages/:seq/task",
    {
      config,
      preHandler,
      schema: {
        operationId: "removeChatTask",
        tags,
        summary: "Remove a message's task",
        params: chatMessageParamsSchema,
        response: {
          200: jsonResponse("The message", chatMessageResponseSchema),
          ...common,
        },
      },
    },
    controller.remove,
  );

  app.patch(
    "/chat/rooms/:roomId/messages/:seq/task",
    {
      config,
      preHandler,
      schema: {
        operationId: "updateChatTask",
        tags,
        summary: "Mark a task done, or open it again",
        params: chatMessageParamsSchema,
        body: chatTaskUpdateRequestSchema,
        response: {
          200: jsonResponse("The message", chatMessageResponseSchema),
          ...common,
        },
      },
    },
    controller.setDone,
  );

  app.get(
    "/chat/rooms/:roomId/tasks",
    {
      preHandler,
      schema: {
        operationId: "listChatTasks",
        tags,
        summary: "A chat's open or done tasks, newest first",
        params: chatRoomParamsSchema,
        querystring: chatTaskListQuerySchema,
        response: {
          200: jsonResponse("Tasks", chatTaskListResponseSchema),
          ...common,
        },
      },
    },
    controller.list,
  );
};

export default tasksRoutes;
