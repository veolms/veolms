import type {
  CreateWhatsAppCampaignRequest,
  MarketingLeadsQuery,
  MarketingOverviewQuery,
  ScheduleWhatsAppCampaignRequest,
  SendWhatsAppTemplateRequest,
  SendWhatsAppTestRequest,
  UpdateWhatsAppCampaignRequest,
  WhatsAppAudienceCountRequest,
  WhatsAppAudiencePreviewRequest,
  WhatsAppCampaignListQuery,
  WhatsAppRecipientListQuery,
} from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import type { CampaignsService } from "./campaigns.service.ts";

type WithId<T = unknown> = FastifyRequest<{ Params: { id: string }; Body: T }>;

export function createCampaignsController(service: CampaignsService) {
  return {
    status: async () => await service.status(),
    countAudience: async (
      request: FastifyRequest<{ Body: WhatsAppAudienceCountRequest }>,
    ) => await service.countAudience(request.body.audience),
    previewAudience: async (
      request: FastifyRequest<{ Body: WhatsAppAudiencePreviewRequest }>,
    ) => await service.previewAudience(request.body),
    overview: async (
      request: FastifyRequest<{ Querystring: MarketingOverviewQuery }>,
    ) => await service.overview(request.query.days),
    leads: async (
      request: FastifyRequest<{ Querystring: MarketingLeadsQuery }>,
    ) => await service.leads(request.query),
    list: async (
      request: FastifyRequest<{ Querystring: WhatsAppCampaignListQuery }>,
    ) => await service.list(request.query),
    get: async (request: WithId) => await service.get(request.params.id),
    create: async (
      request: FastifyRequest<{ Body: CreateWhatsAppCampaignRequest }>,
    ) => await service.create(request.body, request.user!.id),
    update: async (request: WithId<UpdateWhatsAppCampaignRequest>) =>
      await service.update(request.params.id, request.body),
    remove: async (request: WithId) => await service.remove(request.params.id),
    duplicate: async (request: WithId) =>
      await service.duplicate(request.params.id, request.user!.id),
    test: async (request: WithId<SendWhatsAppTestRequest>) =>
      await service.test(request.params.id, request.user!.id, request.body),
    sendTemplate: async (request: WithId<SendWhatsAppTemplateRequest>) =>
      await service.sendTemplate(request.params.id, request.body),
    schedule: async (request: WithId<ScheduleWhatsAppCampaignRequest>) =>
      await service.schedule(request.params.id, request.body.scheduledAt),
    send: async (request: WithId) => await service.sendNow(request.params.id),
    unschedule: async (request: WithId) =>
      await service.unschedule(request.params.id),
    pause: async (request: WithId) => await service.pause(request.params.id),
    resume: async (request: WithId) => await service.resume(request.params.id),
    cancel: async (request: WithId) => await service.cancel(request.params.id),
    report: async (request: WithId) => await service.report(request.params.id),
    recipients: async (
      request: FastifyRequest<{
        Params: { id: string };
        Querystring: WhatsAppRecipientListQuery;
      }>,
    ) => await service.recipients(request.params.id, request.query),
  };
}
