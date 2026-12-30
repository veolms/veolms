import type {
  AssistantProfileRequest,
  AvatarUploadCompleteRequest,
  AvatarUploadPresignRequest,
  VeoAgentAnswerRequest,
  VeoAgentEditRequest,
  VeoAgentFeatureId,
  VeoAgentFeatureRequest,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { VeoAgentFeatures } from "./veo-agent.features.ts";
import type { VeoAgentProfileService } from "./veo-agent.profile.ts";
import type { VeoAgentService } from "./veo-agent.service.ts";

type CardParams = { Params: { cardId: string } };

export function createVeoAgentController({
  service,
  features,
  profile,
}: {
  service: VeoAgentService;
  features: VeoAgentFeatures;
  profile: VeoAgentProfileService;
}) {
  return {
    listFeatures: async () => await features.list(),
    async setFeature(
      request: FastifyRequest<{
        Params: { feature: VeoAgentFeatureId };
        Body: VeoAgentFeatureRequest;
      }>,
    ) {
      const { feature } = request.params;
      const { mode } = request.body;
      request.log.info(
        { userId: request.user!.id, feature, mode },
        "veo-agent feature switched",
      );
      return await features.set(request.user!.id, feature, mode);
    },
    async rename(request: FastifyRequest<{ Body: AssistantProfileRequest }>) {
      request.log.info(
        { userId: request.user!.id, name: request.body.name },
        "veo-agent renamed",
      );
      return profile.rename(request.body);
    },
    async presignAvatarUpload(
      request: FastifyRequest<{ Body: AvatarUploadPresignRequest }>,
    ) {
      return profile.presignAvatarUpload(request.body);
    },
    async completeAvatarUpload(
      request: FastifyRequest<{ Body: AvatarUploadCompleteRequest }>,
    ) {
      return profile.completeAvatarUpload(request.body);
    },
    async removeAvatar() {
      return profile.removeAvatar();
    },
    async info(request: FastifyRequest, reply: FastifyReply) {
      await reply.send(await service.info(request.user!.id));
    },
    async open(request: FastifyRequest, reply: FastifyReply) {
      await reply.send(await service.openConversation(request.user!.id));
    },
    async list(
      request: FastifyRequest<{ Querystring: { roomId: string } }>,
      reply: FastifyReply,
    ) {
      await reply.send(
        await service.listCards(request.user!.id, request.query.roomId),
      );
    },
    async get(request: FastifyRequest<CardParams>, reply: FastifyReply) {
      await reply.send(
        await service.getCard(request.user!.id, request.params.cardId),
      );
    },
    async edit(
      request: FastifyRequest<CardParams & { Body: VeoAgentEditRequest }>,
      reply: FastifyReply,
    ) {
      await reply.send(
        await service.edit(
          request.user!.id,
          request.params.cardId,
          request.body,
        ),
      );
    },
    async answer(
      request: FastifyRequest<CardParams & { Body: VeoAgentAnswerRequest }>,
      reply: FastifyReply,
    ) {
      await reply.send(
        await service.answer(
          request.user!.id,
          request.params.cardId,
          request.body.optionId,
        ),
      );
    },
    async confirm(request: FastifyRequest<CardParams>, reply: FastifyReply) {
      await reply.send(
        await service.confirm(request.user!.id, request.params.cardId),
      );
    },
    async cancel(request: FastifyRequest<CardParams>, reply: FastifyReply) {
      await reply.send(
        await service.cancel(request.user!.id, request.params.cardId),
      );
    },
    async undo(request: FastifyRequest<CardParams>, reply: FastifyReply) {
      await reply.send(
        await service.undo(request.user!.id, request.params.cardId),
      );
    },
    async retry(request: FastifyRequest<CardParams>, reply: FastifyReply) {
      await reply.send(
        await service.retry(request.user!.id, request.params.cardId),
      );
    },
  };
}
