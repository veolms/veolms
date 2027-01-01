import {
  veoConversationFileParamsSchema,
  veoConversationMessagesQuerySchema,
  veoConversationParamsSchema,
  veoConversationReplySchema,
  veoConversationResponseSchema,
  veoConversationsQuerySchema,
  veoConversationsResponseSchema,
} from "@veolms/contracts";
import type {
  FastifyInstance,
  preHandlerAsyncHookHandler,
  RouteShorthandOptions,
} from "fastify";

import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type {
  Room,
  RoomFile,
  RoomList,
  RoomPage,
  RoomReply,
  VeoConversationsController,
} from "./veo-agent.conversations.controller.ts";

type RateLimit = NonNullable<RouteShorthandOptions["config"]>;

/** Chats with the agent, for admins and support managers. */
export function registerVeoConversationRoutes(
  app: FastifyInstance,
  {
    controller,
    preHandler,
    limit,
  }: {
    controller: VeoConversationsController;
    preHandler: preHandlerAsyncHookHandler[];
    limit: RateLimit;
  },
) {
  const errors = {
    400: errorResponse("Invalid request"),
    401: errorResponse("Authentication required"),
    403: errorResponse("Not allowed"),
    404: errorResponse("Not found, or not for the team to read"),
    409: errorResponse("Someone else answers there, or nobody does"),
  };
  const conversation = {
    200: jsonResponse("The chat now", veoConversationResponseSchema),
    ...errors,
  };
  const schema = (operationId: string, summary: string) => ({
    operationId,
    tags: ["Veo Agent"],
    summary,
    params: veoConversationParamsSchema,
    response: conversation,
  });
  const PATH = "/veo-agent/conversations";
  const ONE = `${PATH}/:roomId`;

  app.get<RoomList>(
    PATH,
    {
      preHandler,
      schema: {
        operationId: "listVeoConversations",
        tags: ["Veo Agent"],
        summary: "Learners' chats with the agent, newest first",
        querystring: veoConversationsQuerySchema,
        response: {
          200: jsonResponse("Chats", veoConversationsResponseSchema),
          ...errors,
        },
      },
    },
    controller.list,
  );

  app.get<RoomPage>(
    ONE,
    {
      preHandler,
      schema: {
        ...schema("getVeoConversation", "One chat, its newest messages"),
        querystring: veoConversationMessagesQuerySchema,
      },
    },
    controller.get,
  );

  app.post<Room>(
    `${ONE}/take-over`,
    {
      config: limit,
      preHandler,
      schema: schema("takeOverVeoConversation", "Answer in the agent's place"),
    },
    controller.takeOver,
  );

  app.post<Room>(
    `${ONE}/hand-back`,
    {
      config: limit,
      preHandler,
      schema: schema("handBackVeoConversation", "Let the agent answer again"),
    },
    controller.handBack,
  );

  app.post<RoomReply>(
    `${ONE}/messages`,
    {
      config: limit,
      preHandler,
      schema: {
        ...schema("replyInVeoConversation", "Write to the learner"),
        body: veoConversationReplySchema,
      },
    },
    controller.reply,
  );

  app.get<RoomFile>(
    `${ONE}/files/:uploadId`,
    {
      preHandler,
      schema: {
        operationId: "readVeoConversationFile",
        tags: ["Veo Agent"],
        summary: "Open a file sent in the chat",
        params: veoConversationFileParamsSchema,
        response: errors,
      },
    },
    controller.file,
  );
}
