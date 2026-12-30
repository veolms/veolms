import type {
  ResendFailedWebhooksRequest,
  TestWebhookRequest,
  WebhookDeliveryListQuery,
} from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import type { WebhookDeliveriesService } from "./webhook-deliveries.service.ts";

type ByWebhook = { Params: { webhookId: string } };
type ByDelivery = { Params: { deliveryId: string } };

export function createWebhookDeliveriesController({
  service,
}: {
  service: WebhookDeliveriesService;
}) {
  return {
    list: (
      request: FastifyRequest<
        ByWebhook & { Querystring: WebhookDeliveryListQuery }
      >,
    ) => service.list(request.params.webhookId, request.query),

    get: (request: FastifyRequest<ByDelivery>) =>
      service.get(request.params.deliveryId),

    test: (request: FastifyRequest<ByWebhook & { Body: TestWebhookRequest }>) =>
      service.test(
        request.params.webhookId,
        request.body.type,
        request.user!.id,
      ),

    resend: (request: FastifyRequest<ByDelivery>) =>
      service.resend(request.params.deliveryId, request.user!.id),

    resendFailed: (
      request: FastifyRequest<
        ByWebhook & { Body: ResendFailedWebhooksRequest }
      >,
    ) =>
      service.resendFailed(
        request.params.webhookId,
        request.body,
        request.user!.id,
      ),
  };
}
