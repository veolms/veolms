import type {
  ReadWhatsAppChatRequest,
  SendWhatsAppChatMessageRequest,
  SendWhatsAppChatTemplateRequest,
  StartWhatsAppChatRequest,
  WhatsAppChatListQuery,
} from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import type { ChatsService } from "./chats.service.ts";

type WithId<T = unknown> = FastifyRequest<{ Params: { id: string }; Body: T }>;

export function createChatsController(service: ChatsService) {
  return {
    list: async (
      request: FastifyRequest<{ Querystring: WhatsAppChatListQuery }>,
    ) => await service.list(request.query),
    summary: async () => await service.summary(),
    start: async (
      request: FastifyRequest<{ Body: StartWhatsAppChatRequest }>,
    ) => await service.start(request.body.phoneNo),
    get: async (request: WithId) => await service.get(request.params.id),
    messages: async (
      request: FastifyRequest<{
        Params: { id: string };
        Querystring: { cursor?: string | undefined };
      }>,
    ) => await service.messages(request.params.id, request.query.cursor),
    send: async (request: WithId<SendWhatsAppChatMessageRequest>) =>
      await service.send(request.params.id, request.user!.id, request.body),
    sendTemplate: async (request: WithId<SendWhatsAppChatTemplateRequest>) =>
      await service.sendTemplate(
        request.params.id,
        request.user!.id,
        request.body,
      ),
    read: async (request: WithId<Required<ReadWhatsAppChatRequest>>) =>
      await service.read(request.params.id, request.body.unread),
  };
}
