import type {
  AssistantProfileRequest,
  AvatarUploadCompleteRequest,
  AvatarUploadPresignRequest,
  VeoAgentAnswerRequest,
  VeoAgentConfirmRequest,
  VeoAgentConversationRequest,
  VeoAgentEditRequest,
  VeoAgentFeatureId,
  VeoAgentFeatureRequest,
  VeoAgentSupportTicketRequest,
  VeoHelpAnswerSaveRequest,
  VeoHelpAnswerText,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { VeoAgentFeatures } from "./veo-agent.features.ts";
import { config } from "../../config.ts";
import type { VeoHelp } from "./veo-agent.help.ts";
import type { VeoAgentProfileService } from "./veo-agent.profile.ts";
import type { VeoAgentService } from "./veo-agent.service.ts";

type AnswerParams = { Params: { answerId: string } };
type CardParams = { Params: { cardId: string } };

export function createVeoAgentController({
  service,
  features,
  help,
  profile,
}: {
  service: VeoAgentService;
  features: VeoAgentFeatures;
  help: VeoHelp;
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
    listHelp: async () => await help.list(),
    addHelp: async (request: FastifyRequest<{ Body: VeoHelpAnswerText }>) =>
      await help.create(request.user!.id, request.body),
    addHelpStarters: async (request: FastifyRequest) =>
      await help.addStarters(request.user!.id, new URL(config.WEB_URL).origin),
    saveHelp: async (
      request: FastifyRequest<
        AnswerParams & { Body: VeoHelpAnswerSaveRequest }
      >,
    ) =>
      await help.save(
        request.params.answerId,
        request.body.version,
        request.body.draft,
      ),
    async approveHelp(
      request: FastifyRequest<AnswerParams & { Body: { version: number } }>,
    ) {
      const { answerId } = request.params;
      request.log.info(
        { userId: request.user!.id, answerId },
        "veo help answer approved",
      );
      return await help.approve(
        request.user!.id,
        answerId,
        request.body.version,
      );
    },
    withdrawHelp: async (request: FastifyRequest<AnswerParams>) =>
      await help.withdraw(request.params.answerId),
    removeHelp: async (request: FastifyRequest<AnswerParams>) =>
      await help.remove(request.params.answerId),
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
      const body = request.body as VeoAgentConversationRequest;
      await reply.send(
        await service.openConversation(request.user!.id, body?.noticeSeen),
      );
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
      const body = request.body as VeoAgentConfirmRequest;
      await reply.send(
        await service.confirm(
          request.user!.id,
          request.params.cardId,
          body?.version,
        ),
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
    supportPrefill: async (request: FastifyRequest<CardParams>) =>
      await service.supportPrefill(request.user!.id, request.params.cardId),
    async sendSupportForm(
      request: FastifyRequest<
        CardParams & { Body: VeoAgentSupportTicketRequest }
      >,
      reply: FastifyReply,
    ) {
      await reply
        .status(201)
        .send(
          await service.sendSupportForm(
            request.user!.id,
            request.params.cardId,
            request.body,
          ),
        );
    },
    draftReply: async (
      request: FastifyRequest<{ Params: { ticketId: string } }>,
    ) => await service.draftReply(request.user!.id, request.params.ticketId),
    async keepTogether(
      request: FastifyRequest<CardParams>,
      reply: FastifyReply,
    ) {
      await reply.send(
        await service.keepTogether(request.user!.id, request.params.cardId),
      );
    },
    async retry(request: FastifyRequest<CardParams>, reply: FastifyReply) {
      await reply.send(
        await service.retry(request.user!.id, request.params.cardId),
      );
    },
  };
}
