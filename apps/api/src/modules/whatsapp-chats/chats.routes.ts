import {
  whatsAppChatListQuerySchema,
  whatsAppChatListResponseSchema,
  whatsAppChatMessagesQuerySchema,
  whatsAppChatMessagesResponseSchema,
  whatsAppChatParamsSchema,
  whatsAppChatResponseSchema,
  whatsAppChatSummarySchema,
} from "@veolms/contracts";

import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createChatsController } from "./chats.controller.ts";
import { createChatsService } from "./chats.service.ts";
import { WHATSAPP_PERMISSION } from "./chats.signal.ts";

const BASE = "/whatsapp/chats";
const tags = ["WhatsApp chats"];
const refused = {
  401: errorResponse("Unauthorized"),
  403: errorResponse("Forbidden"),
};
const oneChat = { ...refused, 404: errorResponse("Not found.") };

/** The people who write to our WhatsApp number, for the team's Chat. */
const chatsRoutes: RoutePlugin = async (app, options) => {
  const { requires } = createPermissionPreHandlers(options.database);
  const preHandler = requires(WHATSAPP_PERMISSION, "platform");
  const controller = createChatsController(
    createChatsService({ database: options.database }),
  );

  app.get(
    BASE,
    {
      preHandler,
      schema: {
        operationId: "listWhatsAppChats",
        tags,
        summary: "List chats, the newest message first",
        querystring: whatsAppChatListQuerySchema,
        response: {
          200: jsonResponse("Chats.", whatsAppChatListResponseSchema),
          ...refused,
        },
      },
    },
    controller.list,
  );
  app.get(
    `${BASE}/summary`,
    {
      preHandler,
      schema: {
        operationId: "getWhatsAppChatSummary",
        tags,
        summary: "How many chats are unread",
        response: {
          200: jsonResponse("Counts.", whatsAppChatSummarySchema),
          ...refused,
        },
      },
    },
    controller.summary,
  );
  app.get(
    `${BASE}/:id`,
    {
      preHandler,
      schema: {
        operationId: "getWhatsAppChat",
        tags,
        summary: "One chat",
        params: whatsAppChatParamsSchema,
        response: {
          200: jsonResponse("The chat.", whatsAppChatResponseSchema),
          ...oneChat,
        },
      },
    },
    controller.get,
  );
  app.get(
    `${BASE}/:id/messages`,
    {
      preHandler,
      schema: {
        operationId: "listWhatsAppChatMessages",
        tags,
        summary: "A chat's messages, the newest first",
        params: whatsAppChatParamsSchema,
        querystring: whatsAppChatMessagesQuerySchema,
        response: {
          200: jsonResponse("Messages.", whatsAppChatMessagesResponseSchema),
          ...oneChat,
        },
      },
    },
    controller.messages,
  );
};

export default chatsRoutes;
