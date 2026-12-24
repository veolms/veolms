import {
  readWhatsAppChatRequestSchema,
  sendWhatsAppChatMessageRequestSchema,
  sendWhatsAppChatTemplateRequestSchema,
  startWhatsAppChatRequestSchema,
  whatsAppChatMessageResponseSchema,
  whatsAppChatListQuerySchema,
  whatsAppChatListResponseSchema,
  whatsAppChatMessagesQuerySchema,
  whatsAppChatMessagesResponseSchema,
  whatsAppChatParamsSchema,
  whatsAppChatResponseSchema,
  whatsAppChatSummarySchema,
} from "@veolms/contracts";

import { errorResponse } from "../../lib/errors.ts";
import { perAccount } from "../../lib/rate-limits.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import {
  createCampaignsService,
  createWhatsAppMarketingContext,
} from "../whatsapp-marketing/index.ts";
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
const sending = {
  ...oneChat,
  409: errorResponse("Not possible now; the message says why."),
  429: errorResponse("Too many messages; try again shortly."),
};

/** The people who write to our WhatsApp number, for the team's Chat. */
const chatsRoutes: RoutePlugin = async (app, options) => {
  const { requires } = createPermissionPreHandlers(options.database);
  const preHandler = requires(WHATSAPP_PERMISSION, "platform");
  const context = createWhatsAppMarketingContext({
    database: options.database,
    services: options.services,
    logger: app.log,
  });
  const controller = createChatsController(
    createChatsService({
      database: options.database,
      services: options.services,
      campaigns: createCampaignsService(context),
      numberInfo: context.numberInfo,
      logger: app.log,
    }),
  );
  const message = jsonResponse(
    "The message, as it now stands.",
    whatsAppChatMessageResponseSchema,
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
  app.post(
    BASE,
    {
      preHandler,
      config: { rateLimit: perAccount(30, "1 minute") },
      schema: {
        operationId: "startWhatsAppChat",
        tags,
        summary: "The chat with a number, to write to someone new",
        body: startWhatsAppChatRequestSchema,
        response: {
          200: jsonResponse("The chat.", whatsAppChatResponseSchema),
          ...refused,
          409: errorResponse("That is our own number."),
        },
      },
    },
    controller.start,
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
  app.post(
    `${BASE}/:id/messages`,
    {
      preHandler,
      config: { rateLimit: perAccount(60, "1 minute") },
      schema: {
        operationId: "sendWhatsAppChatMessage",
        tags,
        summary: "Reply, within 24 hours of their last message",
        params: whatsAppChatParamsSchema,
        body: sendWhatsAppChatMessageRequestSchema,
        response: { 200: message, ...sending },
      },
    },
    controller.send,
  );
  app.post(
    `${BASE}/:id/templates`,
    {
      preHandler,
      config: { rateLimit: perAccount(10, "1 minute") },
      schema: {
        operationId: "sendWhatsAppChatTemplate",
        tags,
        summary: "Send an approved template, at any time",
        params: whatsAppChatParamsSchema,
        body: sendWhatsAppChatTemplateRequestSchema,
        response: { 200: message, ...sending },
      },
    },
    controller.sendTemplate,
  );
  app.post(
    `${BASE}/:id/read`,
    {
      preHandler,
      schema: {
        operationId: "readWhatsAppChat",
        tags,
        summary: "Read by the team, or back to unread",
        params: whatsAppChatParamsSchema,
        body: readWhatsAppChatRequestSchema,
        response: {
          200: jsonResponse("The chat.", whatsAppChatResponseSchema),
          ...oneChat,
        },
      },
    },
    controller.read,
  );
};

export default chatsRoutes;
