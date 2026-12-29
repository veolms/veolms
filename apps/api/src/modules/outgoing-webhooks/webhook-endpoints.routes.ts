import {
  createWebhookEndpointRequestSchema,
  turnOnWebhookRequestSchema,
  updateWebhookEndpointRequestSchema,
  webhookEndpointListSchema,
  webhookEndpointSchema,
  webhookEndpointWithSecretSchema,
  webhookEventTypeListSchema,
} from "@veolms/contracts";
import { z } from "zod";

import { config } from "../../config.ts";
import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createWebhookEndpointsController } from "./webhook-endpoints.controller.ts";
import { createWebhookEndpointsService } from "./webhook-endpoints.service.ts";

const tags = ["Webhooks"];
const params = z.object({ webhookId: z.uuid() });
const refused = {
  401: errorResponse("Unauthorized"),
  403: errorResponse("Forbidden"),
};
const refusedOrMissing = {
  ...refused,
  404: errorResponse("There is no such webhook"),
};

/** Webhooks (Platform > Webhooks, docs/webhooks.md), for `webhook.manage`. */
const webhookEndpointsRoutes: RoutePlugin = async (app, options) => {
  const { requires } = createPermissionPreHandlers(options.database);
  const manage = requires("webhook.manage");
  const controller = createWebhookEndpointsController({
    service: createWebhookEndpointsService({
      database: options.database,
      config,
      logger: app.log,
    }),
  });

  app.get(
    "/webhook-event-types",
    {
      preHandler: manage,
      schema: {
        operationId: "listWebhookEventTypes",
        tags,
        summary: "What a webhook can be sent, with an example of each",
        response: {
          200: jsonResponse("Every event.", webhookEventTypeListSchema),
          ...refused,
        },
      },
    },
    controller.eventTypes,
  );

  app.get(
    "/webhook-endpoints",
    {
      preHandler: manage,
      schema: {
        operationId: "listWebhookEndpoints",
        tags,
        summary: "List the webhooks",
        response: {
          200: jsonResponse(
            "Every webhook, newest first, without addresses.",
            webhookEndpointListSchema,
          ),
          ...refused,
        },
      },
    },
    controller.list,
  );

  app.post(
    "/webhook-endpoints",
    {
      preHandler: manage,
      schema: {
        operationId: "createWebhookEndpoint",
        tags,
        summary: "Add a webhook",
        body: createWebhookEndpointRequestSchema,
        response: {
          201: jsonResponse(
            "The new webhook, with its secret this one time.",
            webhookEndpointWithSecretSchema,
          ),
          400: errorResponse("The address cannot be used"),
          409: errorResponse("There are as many webhooks as allowed"),
          ...refused,
        },
      },
    },
    controller.create,
  );

  app.get(
    "/webhook-endpoints/:webhookId",
    {
      preHandler: manage,
      schema: {
        operationId: "getWebhookEndpoint",
        tags,
        summary: "Read a webhook, with its address",
        params,
        response: {
          200: jsonResponse("The webhook.", webhookEndpointSchema),
          ...refusedOrMissing,
        },
      },
    },
    controller.get,
  );

  app.patch(
    "/webhook-endpoints/:webhookId",
    {
      preHandler: manage,
      schema: {
        operationId: "updateWebhookEndpoint",
        tags,
        summary: "Change a webhook",
        description:
          "Waiting messages go to a new address. Those of an event no longer chosen are cancelled.",
        params,
        body: updateWebhookEndpointRequestSchema,
        response: {
          200: jsonResponse("The changed webhook.", webhookEndpointSchema),
          400: errorResponse("The address cannot be used"),
          ...refusedOrMissing,
        },
      },
    },
    controller.update,
  );

  app.delete(
    "/webhook-endpoints/:webhookId",
    {
      preHandler: manage,
      schema: {
        operationId: "deleteWebhookEndpoint",
        tags,
        summary: "Delete a webhook",
        params,
        response: {
          200: jsonResponse("Deleted.", z.object({ deleted: z.literal(true) })),
          ...refusedOrMissing,
        },
      },
    },
    controller.remove,
  );

  app.post(
    "/webhook-endpoints/:webhookId/turn-on",
    {
      preHandler: manage,
      schema: {
        operationId: "turnOnWebhookEndpoint",
        tags,
        summary: "Turn a webhook on, or on again after it was held",
        params,
        body: turnOnWebhookRequestSchema,
        response: {
          200: jsonResponse("The webhook, on.", webhookEndpointSchema),
          409: errorResponse("Its address or secret must be entered again"),
          ...refusedOrMissing,
        },
      },
    },
    controller.turnOn,
  );

  app.post(
    "/webhook-endpoints/:webhookId/turn-off",
    {
      preHandler: manage,
      schema: {
        operationId: "turnOffWebhookEndpoint",
        tags,
        summary: "Turn a webhook off",
        description: "New events are not collected. Waiting messages stay.",
        params,
        response: {
          200: jsonResponse("The webhook, off.", webhookEndpointSchema),
          ...refusedOrMissing,
        },
      },
    },
    controller.turnOff,
  );

  app.post(
    "/webhook-endpoints/:webhookId/renew-secret",
    {
      preHandler: manage,
      schema: {
        operationId: "renewWebhookSecret",
        tags,
        summary: "Make a new signing secret",
        description:
          "The old one signs too for 24 hours, unless it is stopped.",
        params,
        response: {
          200: jsonResponse(
            "The webhook, with its new secret this one time.",
            webhookEndpointWithSecretSchema,
          ),
          ...refusedOrMissing,
        },
      },
    },
    controller.renewSecret,
  );

  app.post(
    "/webhook-endpoints/:webhookId/stop-previous-secret",
    {
      preHandler: manage,
      schema: {
        operationId: "stopPreviousWebhookSecret",
        tags,
        summary: "Stop a renewed secret's old one at once",
        params,
        response: {
          200: jsonResponse("The webhook.", webhookEndpointSchema),
          ...refusedOrMissing,
        },
      },
    },
    controller.stopPreviousSecret,
  );
};

export default webhookEndpointsRoutes;
