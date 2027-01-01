import { jsonResponse } from "../../../lib/responses.ts";
import { errorResponse } from "../../../lib/errors.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createMediaService } from "../media.service.ts";
import { createMediaController } from "../media.controller.ts";
import {
  veoMediaWebhookPayloadSchema,
  veoMediaWebhookResponseSchema,
} from "./veo-media-webhook.schema.ts";
import { keepRawJsonBody } from "./raw-json-body.ts";

const veoMediaWebhookRoutes: RoutePlugin = async (app, options) => {
  keepRawJsonBody(app);

  const service = createMediaService({
    database: options.database,
    services: options.services,
  });
  const controller = createMediaController({ service });

  app.post(
    "/webhooks/veo-media",
    {
      schema: {
        operationId: "handleVeoMediaWebhook",
        tags: ["Media - Webhooks"],
        summary: "Ingest Veo Media video events",
        description:
          "Verifies the veolms-signature header and moves a lesson video uploaded to Veo Media along (processing, ready, errored, deleted).",
        body: veoMediaWebhookPayloadSchema,
        response: {
          200: jsonResponse(
            "Webhook processed successfully",
            veoMediaWebhookResponseSchema,
          ),
          400: errorResponse("Invalid webhook payload"),
          401: errorResponse("Invalid signature"),
        },
      },
    },
    controller.handleVeoMediaWebhook,
  );
};

export default veoMediaWebhookRoutes;
