import {
  resendFailedWebhooksRequestSchema,
  resendFailedWebhooksResultSchema,
  testWebhookRequestSchema,
  webhookDeliveryListQuerySchema,
  webhookDeliveryListSchema,
  webhookDeliverySchema,
} from "@veolms/contracts";
import { z } from "zod";

import { config } from "../../config.ts";
import { errorResponse } from "../../lib/errors.ts";
import { perAccount } from "../../lib/rate-limits.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createWebhookDeliveriesController } from "./webhook-deliveries.controller.ts";
import { createWebhookDeliveriesService } from "./webhook-deliveries.service.ts";

const tags = ["Webhooks"];
const byWebhook = z.object({ webhookId: z.uuid() });
const byDelivery = z.object({ deliveryId: z.uuid() });
const refused = {
  401: errorResponse("Unauthorized"),
  403: errorResponse("Forbidden"),
  404: errorResponse("There is no such webhook or message"),
};
/** Each makes this server send something somewhere. */
const rateLimit = perAccount(10, "1 minute");

/** What was sent to a webhook (Platform > Webhooks), for `webhook.manage`. */
const webhookDeliveriesRoutes: RoutePlugin = async (app, options) => {
  const { requires } = createPermissionPreHandlers(options.database);
  const manage = requires("webhook.manage");
  const controller = createWebhookDeliveriesController({
    service: createWebhookDeliveriesService({
      database: options.database,
      config,
      logger: app.log,
    }),
  });

  app.get(
    "/webhook-endpoints/:webhookId/deliveries",
    {
      preHandler: manage,
      schema: {
        operationId: "listWebhookDeliveries",
        tags,
        summary: "What was sent to a webhook in the last 30 days, newest first",
        params: byWebhook,
        querystring: webhookDeliveryListQuerySchema,
        response: {
          200: jsonResponse("A page of messages.", webhookDeliveryListSchema),
          ...refused,
        },
      },
    },
    controller.list,
  );

  app.get(
    "/webhook-endpoints/deliveries/:deliveryId",
    {
      preHandler: manage,
      schema: {
        operationId: "getWebhookDelivery",
        tags,
        summary: "Read a message, with each try and its answer",
        params: byDelivery,
        response: {
          200: jsonResponse("The message.", webhookDeliverySchema),
          ...refused,
        },
      },
    },
    controller.get,
  );

  app.post(
    "/webhook-endpoints/:webhookId/test",
    {
      preHandler: manage,
      config: { rateLimit },
      schema: {
        operationId: "testWebhookEndpoint",
        tags,
        summary: "Send an example message now",
        description:
          "Marked `test: true`. One try, also while the webhook is off; it does not count as failing.",
        params: byWebhook,
        body: testWebhookRequestSchema,
        response: {
          200: jsonResponse("What came of it.", webhookDeliverySchema),
          409: errorResponse("It cannot be sent now"),
          ...refused,
        },
      },
    },
    controller.test,
  );

  app.post(
    "/webhook-endpoints/deliveries/:deliveryId/resend",
    {
      preHandler: manage,
      config: { rateLimit },
      schema: {
        operationId: "resendWebhookDelivery",
        tags,
        summary: "Send a message again",
        description:
          "The same event id and text, to the present address. A receiver that skips ids it knows will skip it.",
        params: byDelivery,
        response: {
          200: jsonResponse("The queued message.", webhookDeliverySchema),
          409: errorResponse("A test message is not sent again"),
          ...refused,
        },
      },
    },
    controller.resend,
  );

  app.post(
    "/webhook-endpoints/:webhookId/resend-failed",
    {
      preHandler: manage,
      config: { rateLimit },
      schema: {
        operationId: "resendFailedWebhookDeliveries",
        tags,
        summary: "Send all failed messages of a period again",
        params: byWebhook,
        body: resendFailedWebhooksRequestSchema,
        response: {
          200: jsonResponse(
            "How many were queued, 1,000 at most.",
            resendFailedWebhooksResultSchema,
          ),
          ...refused,
        },
      },
    },
    controller.resendFailed,
  );
};

export default webhookDeliveriesRoutes;
