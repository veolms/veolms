import type {
  CreateWebhookEndpointRequest,
  TurnOnWebhookRequest,
  UpdateWebhookEndpointRequest,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { WebhookEndpointsService } from "./webhook-endpoints.service.ts";

type ById = { Params: { webhookId: string } };

export function createWebhookEndpointsController({
  service,
}: {
  service: WebhookEndpointsService;
}) {
  return {
    list: () => service.list(),

    eventTypes: () => service.eventTypes(),

    async create(
      request: FastifyRequest<{ Body: CreateWebhookEndpointRequest }>,
      reply: FastifyReply,
    ) {
      const created = await service.create(request.body, request.user!.id);
      return reply.code(201).send(created);
    },

    get: (request: FastifyRequest<ById>) =>
      service.get(request.params.webhookId),

    update: (
      request: FastifyRequest<ById & { Body: UpdateWebhookEndpointRequest }>,
    ) =>
      service.update(request.params.webhookId, request.body, request.user!.id),

    async remove(request: FastifyRequest<ById>) {
      await service.remove(request.params.webhookId, request.user!.id);
      return { deleted: true as const };
    },

    turnOn: (request: FastifyRequest<ById & { Body: TurnOnWebhookRequest }>) =>
      service.turnOn(
        request.params.webhookId,
        request.body.waiting,
        request.user!.id,
      ),

    turnOff: (request: FastifyRequest<ById>) =>
      service.turnOff(request.params.webhookId, request.user!.id),

    renewSecret: (request: FastifyRequest<ById>) =>
      service.renewSecret(request.params.webhookId, request.user!.id),

    stopPreviousSecret: (request: FastifyRequest<ById>) =>
      service.stopPreviousSecret(request.params.webhookId, request.user!.id),
  };
}
