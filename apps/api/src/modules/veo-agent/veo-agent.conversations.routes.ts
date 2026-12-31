import {
  veoConversationFileParamsSchema,
  veoConversationMessagesQuerySchema,
  veoConversationParamsSchema,
  veoConversationReplySchema,
  veoConversationResponseSchema,
  veoConversationsQuerySchema,
  veoConversationsResponseSchema,
  type VeoConversationReply,
  type VeoConversationsQuery,
} from "@veolms/contracts";
import type {
  FastifyInstance,
  FastifyRequest,
  preHandlerAsyncHookHandler,
  RouteShorthandOptions,
} from "fastify";

import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { VeoConversations } from "./veo-agent.conversations.ts";

type Room = { Params: { roomId: string } };
type RateLimit = NonNullable<RouteShorthandOptions["config"]>;

/** Chats with the agent, for admins and support managers. */
export function registerVeoConversationRoutes(
  app: FastifyInstance,
  {
    service,
    preHandler,
    limit,
  }: {
    service: VeoConversations;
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

  app.get(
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
    async (request: FastifyRequest<{ Querystring: VeoConversationsQuery }>) =>
      await service.list(request.user!.id, request.query),
  );

  app.get(
    ONE,
    {
      preHandler,
      schema: {
        ...schema("getVeoConversation", "One chat, its newest messages"),
        querystring: veoConversationMessagesQuerySchema,
      },
    },
    async (
      request: FastifyRequest<Room & { Querystring: { before?: number } }>,
    ) =>
      await service.get(
        request.user!.id,
        request.params.roomId,
        request.query.before,
      ),
  );

  app.post<Room>(
    `${ONE}/take-over`,
    {
      config: limit,
      preHandler,
      schema: schema("takeOverVeoConversation", "Answer in the agent's place"),
    },
    async (request) =>
      await service.takeOver(request.user!.id, request.params.roomId),
  );

  app.post<Room>(
    `${ONE}/hand-back`,
    {
      config: limit,
      preHandler,
      schema: schema("handBackVeoConversation", "Let the agent answer again"),
    },
    async (request) =>
      await service.handBack(request.user!.id, request.params.roomId),
  );

  app.post(
    `${ONE}/messages`,
    {
      config: limit,
      preHandler,
      schema: {
        ...schema("replyInVeoConversation", "Write to the learner"),
        body: veoConversationReplySchema,
      },
    },
    async (request: FastifyRequest<Room & { Body: VeoConversationReply }>) =>
      await service.reply(
        request.user!.id,
        request.params.roomId,
        request.body,
      ),
  );

  app.get(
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
    async (
      request: FastifyRequest<{ Params: { roomId: string; uploadId: string } }>,
      reply,
    ) => {
      const file = await service.file(
        request.user!.id,
        request.params.roomId,
        request.params.uploadId,
      );
      const name = file.name.replace(/[^\x20-\x7e]|["\\]/g, "_");
      return await reply
        .header(
          "Content-Type",
          file.shown ? file.mimeType : "application/octet-stream",
        )
        .header("Content-Length", String(file.size))
        .header(
          "Content-Disposition",
          `${file.shown ? "inline" : "attachment"}; filename="${name}"`,
        )
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; sandbox")
        .header("Cache-Control", "private, no-store")
        .send(file.stream);
    },
  );
}
