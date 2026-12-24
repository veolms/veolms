import { z } from "zod";

import { config } from "../../config.ts";
import { sharedBatchWriter } from "../../lib/batch-writer.ts";
import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createWhatsAppMarketingWebhookListener } from "../whatsapp-marketing/index.ts";
import { createWhatsAppController } from "./whatsapp.controller.ts";
import { createWhatsAppService } from "./whatsapp.service.ts";

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

/** Meta's webhook for WhatsApp: GET to verify the address, POST deliveries. */
const whatsappRoutes: RoutePlugin = async (app, options) => {
  // The raw bytes are kept to check Meta's signature. Scoped to this plugin,
  // like the payment webhooks' parser.
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer" },
    (req, body: Buffer, done) => {
      req.rawBody = body;
      if (body.length === 0) {
        done(null, null);
        return;
      }
      try {
        done(null, JSON.parse(body.toString("utf-8")));
      } catch {
        const error = new Error("Invalid JSON") as Error & {
          statusCode?: number;
        };
        error.statusCode = 400;
        done(error, undefined);
      }
    },
  );

  const service = createWhatsAppService({
    database: options.database,
    services: options.services,
    logger: app.log,
    listener: createWhatsAppMarketingWebhookListener(),
  });
  // Meta reports every message several times over, so a campaign brings many
  // deliveries at once: stored together, then processed together.
  const processing = sharedBatchWriter<string>(app, options.database, {
    name: "whatsapp-webhook-processing",
    write: async (ids) => void (await service.processWebhookEvents(ids)),
    logger: app.log,
    addDelayMs: 50,
  });
  const deliveries = sharedBatchWriter<Record<string, unknown>>(
    app,
    options.database,
    {
      name: "whatsapp-webhook-deliveries",
      write: async (payloads) => {
        for (const id of await service.storeWebhookEvents(payloads)) {
          processing.add(id);
        }
      },
      logger: app.log,
      maxBatch: 100,
    },
  );
  const controller = createWhatsAppController({
    storeDelivery: (payload) => deliveries.save(payload),
    appSecret: config.WHATSAPP_APP_SECRET,
    verifyToken: config.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
  });

  app.get(
    "/webhooks/whatsapp",
    {
      config: { rawResponse: true },
      schema: {
        operationId: "verifyWhatsAppWebhook",
        tags: ["WhatsApp"],
        summary: "Meta webhook verification",
        description:
          "Answers Meta's challenge when the webhook address is saved in the Meta app, if the verify token matches WHATSAPP_WEBHOOK_VERIFY_TOKEN.",
        querystring: z.object({
          "hub.mode": z.string().max(40).optional(),
          "hub.verify_token": z.string().max(200).optional(),
          "hub.challenge": z.string().max(200).optional(),
        }),
        response: {
          200: {
            description: "The challenge, as plain text.",
            content: { "text/plain": { schema: z.string() } },
          },
          403: errorResponse("The verify token does not match."),
        },
      },
    },
    controller.verifyWebhook,
  );

  app.post(
    "/webhooks/whatsapp",
    {
      // Meta batches; this is far above what one number produces.
      config: { rateLimit: { max: 600, timeWindow: "1 minute" } },
      bodyLimit: 1024 * 1024,
      schema: {
        operationId: "receiveWhatsAppWebhook",
        tags: ["WhatsApp"],
        summary: "Meta webhook deliveries",
        description:
          "Message statuses and incoming messages from Meta. The X-Hub-Signature-256 header is checked with the app secret; the delivery is stored and processed in the background.",
        response: {
          200: jsonResponse(
            "Delivery stored.",
            z.object({ received: z.boolean() }),
          ),
          400: errorResponse("Invalid payload."),
          401: errorResponse("Invalid signature."),
          503: errorResponse("WhatsApp webhooks are not set up."),
        },
      },
    },
    controller.receiveWebhook,
  );
};

export default whatsappRoutes;
