import type {
  DeleteWhatsAppTemplateQuery,
  DuplicateWhatsAppTemplateRequest,
  GetWhatsAppTemplateQuery,
  WhatsAppMediaPresignRequest,
  WhatsAppTemplateDraft,
  WhatsAppTemplateListQuery,
} from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import type { TemplateMediaService } from "./template-media.service.ts";
import type { TemplatesService } from "./templates.service.ts";

type WithId<T = unknown> = FastifyRequest<{ Params: { id: string }; Body: T }>;

/** Without `marketing.manage` (the first key asked), only what can be sent. */
const approvedOnly = (request: FastifyRequest) =>
  request.authorization?.permission !== "marketing.manage";

export function createTemplatesController(
  service: TemplatesService,
  media: TemplateMediaService,
) {
  return {
    list: async (
      request: FastifyRequest<{ Querystring: WhatsAppTemplateListQuery }>,
    ) =>
      await service.list(
        approvedOnly(request)
          ? { ...request.query, status: "approved" }
          : request.query,
      ),
    get: async (
      request: FastifyRequest<{
        Params: { id: string };
        Querystring: GetWhatsAppTemplateQuery;
      }>,
    ) =>
      approvedOnly(request)
        ? await service.getApproved(request.params.id)
        : await service.get(
            request.params.id,
            request.query.deleted === "true",
          ),
    create: async (request: FastifyRequest<{ Body: WhatsAppTemplateDraft }>) =>
      await service.create(request.body, request.user!.id),
    update: async (request: WithId<WhatsAppTemplateDraft>) =>
      await service.update(request.params.id, request.body),
    submit: async (request: WithId<WhatsAppTemplateDraft>) =>
      await service.submit(request.params.id, request.body),
    duplicate: async (request: WithId<DuplicateWhatsAppTemplateRequest>) =>
      await service.duplicate(
        request.params.id,
        request.body,
        request.user!.id,
      ),
    remove: async (
      request: FastifyRequest<{
        Params: { id: string };
        Querystring: DeleteWhatsAppTemplateQuery;
      }>,
    ) =>
      await service.remove(
        request.params.id,
        request.query.allLanguages === "true",
        request.user!.id,
      ),
    sync: async () => await service.sync(),
    presignMedia: async (
      request: FastifyRequest<{ Body: WhatsAppMediaPresignRequest }>,
    ) => await media.presign(request.body, request.user!.id),
    completeMedia: async (
      request: FastifyRequest<{ Params: { mediaId: string } }>,
    ) => await media.complete(request.params.mediaId),
  };
}
