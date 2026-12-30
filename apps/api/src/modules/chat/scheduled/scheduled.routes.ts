import {
  chatOkResponseSchema,
  chatScheduledListResponseSchema,
  chatScheduledParamsSchema,
  chatScheduledResponseSchema,
  chatScheduleMessageRequestSchema,
  chatUpdateScheduledRequestSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../../authorization/index.ts";
import {
  createChatDirectLinks,
  withChatDirectLinks,
} from "../shared/chat.direct-links.ts";
import {
  chatTags as tags,
  perUser,
  requireChatEnabled,
} from "../shared/chat.http.ts";
import { getChatRuntime } from "../shared/chat.runtime.ts";
import { createScheduledController } from "./scheduled.controller.ts";
import { createScheduledService } from "./scheduled.service.ts";

/**
 * Messages sent later. Every route answers for the signed-in person's own
 * messages only: nobody, an admin included, can reach someone else's.
 */
const scheduledRoutes: RoutePlugin = async (app, options) => {
  const { signedIn } = createPermissionPreHandlers(options.database);
  const runtime = getChatRuntime(app, options.database);
  const controller = withChatDirectLinks(
    createScheduledController({ service: createScheduledService(runtime) }),
    createChatDirectLinks(runtime, options.services.storage),
  );
  const preHandler = [...signedIn, requireChatEnabled];
  const config = { rateLimit: perUser(60, "1 minute") };
  const common = {
    401: errorResponse("Authentication required"),
    403: errorResponse("Not allowed to send messages later"),
    404: errorResponse("Already sent or deleted"),
    409: errorResponse("Too many wait, or it is being sent right now"),
  };
  const one = {
    200: jsonResponse("The waiting message", chatScheduledResponseSchema),
    ...common,
  };

  app.get(
    "/chat/scheduled",
    {
      preHandler,
      schema: {
        operationId: "listScheduledChatMessages",
        tags,
        summary: "Your messages that wait to be sent, the soonest first",
        response: {
          200: jsonResponse(
            "The waiting messages",
            chatScheduledListResponseSchema,
          ),
          ...common,
        },
      },
    },
    controller.list,
  );

  app.post(
    "/chat/scheduled",
    {
      config,
      preHandler,
      schema: {
        operationId: "scheduleChatMessage",
        tags,
        summary: "Send a message later",
        body: chatScheduleMessageRequestSchema,
        response: {
          201: jsonResponse("The waiting message", chatScheduledResponseSchema),
          400: errorResponse("The time is over, or the message is not valid"),
          ...common,
        },
      },
    },
    controller.create,
  );

  app.patch(
    "/chat/scheduled/:id",
    {
      config,
      preHandler,
      schema: {
        operationId: "updateScheduledChatMessage",
        tags,
        summary: "Change a waiting message's text, files or time",
        params: chatScheduledParamsSchema,
        body: chatUpdateScheduledRequestSchema,
        response: {
          400: errorResponse("The time is over, or the message is not valid"),
          ...one,
        },
      },
    },
    controller.update,
  );

  app.delete(
    "/chat/scheduled/:id",
    {
      config,
      preHandler,
      schema: {
        operationId: "deleteScheduledChatMessage",
        tags,
        summary: "Delete a waiting message: it is never sent",
        params: chatScheduledParamsSchema,
        response: {
          200: jsonResponse("Deleted", chatOkResponseSchema),
          ...common,
        },
      },
    },
    controller.remove,
  );

  app.post(
    "/chat/scheduled/:id/restore",
    {
      config,
      preHandler,
      schema: {
        operationId: "restoreScheduledChatMessage",
        tags,
        summary: "Undo deleting a waiting message",
        params: chatScheduledParamsSchema,
        response: one,
      },
    },
    controller.restore,
  );

  app.post(
    "/chat/scheduled/:id/send",
    {
      config,
      preHandler,
      schema: {
        operationId: "sendScheduledChatMessageNow",
        tags,
        summary: "Send a waiting message now",
        params: chatScheduledParamsSchema,
        response: {
          200: jsonResponse("Sent", chatOkResponseSchema),
          400: errorResponse("It can't be sent"),
          429: errorResponse("Slow mode is on"),
          ...common,
        },
      },
    },
    controller.sendNow,
  );
};

export default scheduledRoutes;
