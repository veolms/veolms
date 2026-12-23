import { jsonResponse } from "../../../lib/responses.ts";
import { errorResponse } from "../../../lib/errors.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createMediaService } from "../media.service.ts";
import { createMediaController } from "../media.controller.ts";
import {
  mediaConvertWebhookPayloadSchema,
  mediaConvertWebhookResponseSchema,
} from "./mediaconvert-webhook.schema.ts";
import { keepRawJsonBody } from "./raw-json-body.ts";

const mediaconvertWebhookRoutes: RoutePlugin = async (app, options) => {
  keepRawJsonBody(app);

  const service = createMediaService({
    database: options.database,
    services: options.services,
  });

  const controller = createMediaController({ service });

  // POST /webhooks/mediaconvert - Ingestion endpoint for AWS MediaConvert webhook events
  app.post(
    "/webhooks/mediaconvert",
    {
      schema: {
        operationId: "handleMediaConvertWebhook",
        tags: ["Media - Webhooks"],
        summary: "Ingest AWS MediaConvert state change webhook events",
        description:
          "Verifies webhook signature (if secret configured) and updates video job status and media readiness.",
        body: mediaConvertWebhookPayloadSchema,
        response: {
          200: jsonResponse(
            "Webhook processed successfully",
            mediaConvertWebhookResponseSchema,
          ),
          400: errorResponse("Invalid webhook payload"),
          401: errorResponse("Invalid signature"),
        },
      },
    },
    controller.handleMediaConvertWebhook,
  );
};

export default mediaconvertWebhookRoutes;
