import type { WhatsAppChatListQuery } from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import type { ChatsService } from "./chats.service.ts";

type WithId = FastifyRequest<{ Params: { id: string } }>;

export function createChatsController(service: ChatsService) {
  return {
    list: async (
      request: FastifyRequest<{ Querystring: WhatsAppChatListQuery }>,
    ) => await service.list(request.query),
    summary: async () => await service.summary(),
    get: async (request: WithId) => await service.get(request.params.id),
    messages: async (
      request: FastifyRequest<{
        Params: { id: string };
        Querystring: { cursor?: string | undefined };
      }>,
    ) => await service.messages(request.params.id, request.query.cursor),
  };
}
