import { secureCompare, verifyWhatsAppSignature } from "@veolms/services";
import type { FastifyReply, FastifyRequest } from "fastify";

import { AppError } from "../../lib/errors.ts";
import type { WhatsAppService } from "./whatsapp.service.ts";

export interface WebhookVerifyQuery {
  "hub.mode"?: string | undefined;
  "hub.verify_token"?: string | undefined;
  "hub.challenge"?: string | undefined;
}

export function createWhatsAppController({
  service,
  appSecret,
  verifyToken,
}: {
  service: WhatsAppService;
  appSecret: string | undefined;
  verifyToken: string | undefined;
}) {
  /**
   * Meta's one-time check when the webhook address is saved in the app:
   * answer the challenge only when the token is ours.
   */
  async function verifyWebhook(
    request: FastifyRequest<{ Querystring: WebhookVerifyQuery }>,
    reply: FastifyReply,
  ) {
    const query = request.query;
    const token = query["hub.verify_token"] ?? "";
    if (
      !verifyToken ||
      query["hub.mode"] !== "subscribe" ||
      !secureCompare(token, verifyToken)
    ) {
      throw new AppError(403, "FORBIDDEN", "Verification failed.");
    }
    return reply
      .type("text/plain; charset=utf-8")
      .send(query["hub.challenge"] ?? "");
  }

  /**
   * A delivery from Meta: statuses for messages we sent, and messages people
   * sent us. Checked, stored, answered at once (Meta retries slow or failed
   * answers), then processed in the background.
   */
  async function receiveWebhook(request: FastifyRequest, reply: FastifyReply) {
    const signature = request.headers["x-hub-signature-256"];
    if (!appSecret) {
      throw new AppError(
        503,
        "WHATSAPP_NOT_CONFIGURED",
        "WhatsApp webhooks are not set up.",
      );
    }
    if (
      !request.rawBody ||
      !verifyWhatsAppSignature(
        request.rawBody,
        Array.isArray(signature) ? signature[0] : signature,
        appSecret,
      )
    ) {
      throw new AppError(401, "INVALID_SIGNATURE", "Invalid signature.");
    }
    const body = request.body;
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new AppError(400, "INVALID_PAYLOAD", "Invalid payload.");
    }
    const eventId = await service.storeWebhookEvent(
      body as Record<string, unknown>,
    );
    // Processed after the answer is sent; the background sweep picks it up
    // if this server stops first.
    setImmediate(() => {
      void service.processWebhookEvent(eventId);
    });
    return reply.code(200).send({ received: true });
  }

  return { verifyWebhook, receiveWebhook };
}
