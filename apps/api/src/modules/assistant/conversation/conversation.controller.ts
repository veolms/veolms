import type {
  AssistantOptionsRequest,
  AssistantProfileRequest,
  AvatarUploadCompleteRequest,
  AvatarUploadPresignRequest,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { ConversationService } from "./conversation.service.ts";

export function createConversationController({
  service,
}: {
  service: ConversationService;
}) {
  return {
    async info(request: FastifyRequest) {
      return service.info(request.user!.id);
    },

    async open(request: FastifyRequest, reply: FastifyReply) {
      const result = await service.open(request.user!.id);
      reply.code(200);
      return result;
    },

    async cards(
      request: FastifyRequest<{
        Querystring: { roomId: string; fromSeq?: number };
      }>,
    ) {
      return service.cards(
        request.user!.id,
        request.query.roomId,
        request.query.fromSeq,
      );
    },

    async card(request: FastifyRequest<{ Params: { cardId: string } }>) {
      return service.card(request.user!.id, request.params.cardId);
    },

    async setOptions(
      request: FastifyRequest<{ Body: AssistantOptionsRequest }>,
    ) {
      return service.setOptions(request.user!.id, request.body);
    },

    async rename(request: FastifyRequest<{ Body: AssistantProfileRequest }>) {
      request.log.info(
        { userId: request.user!.id, name: request.body.name },
        "assistant renamed",
      );
      return service.rename(request.body);
    },

    async stop(request: FastifyRequest<{ Params: { cardId: string } }>) {
      return service.stop(request.user!.id, request.params.cardId);
    },

    async presignAvatarUpload(
      request: FastifyRequest<{ Body: AvatarUploadPresignRequest }>,
    ) {
      return service.presignAvatarUpload(request.body);
    },

    async completeAvatarUpload(
      request: FastifyRequest<{ Body: AvatarUploadCompleteRequest }>,
    ) {
      return service.completeAvatarUpload(request.body);
    },

    async removeAvatar() {
      return service.removeAvatar();
    },
  };
}
