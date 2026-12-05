import type { Database, WhatsAppMessageStatus } from "@veolms/database";
import {
  type AppServices,
  authenticationTemplate,
  mapWhatsAppError,
  type WhatsAppSendResult,
} from "@veolms/services";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import { config } from "../../config.ts";
import * as whatsappRepository from "./whatsapp.repository.ts";
import {
  isOptInText,
  isOptOutText,
  readWebhookPayload,
  type WebhookStatus,
} from "./whatsapp.webhook-payload.ts";

/** How long Meta's raw webhook deliveries are kept. */
export const WEBHOOK_EVENT_RETENTION_DAYS = 30;
/**
 * How long the record of each WhatsApp message (number, purpose, delivery
 * status) is kept, as the Privacy Policy says: one year.
 */
export const MESSAGE_RETENTION_DAYS = 365;
/** An event that failed this often is left for a person to look at. */
const WEBHOOK_EVENT_MAX_ATTEMPTS = 5;

export interface WhatsAppServiceOptions {
  database: Kysely<Database>;
  services: Partial<Pick<AppServices, "whatsapp">>;
  logger?: FastifyBaseLogger | undefined;
  templateName?: string | undefined;
  templateLanguage?: string | undefined;
  /** Our sending number's ID; deliveries about other numbers are ignored. */
  phoneNumberId?: string | undefined;
}

export interface VerificationCodeMessage {
  phoneNo: string;
  userId?: string | null | undefined;
  /** The OTP purpose, e.g. "phone_verification". */
  purpose: string;
  code: string;
}

export interface CodeDeliveryStatus {
  channel: "whatsapp";
  status: WhatsAppMessageStatus;
  /** Our error name (WhatsAppErrorCode) when it failed. */
  errorCode: string | null;
  sentAt: Date;
}

/**
 * WhatsApp's public use cases: sending (verification codes today; receipts,
 * reminders and marketing later), and what Meta's webhook tells us back.
 */
export function createWhatsAppService({
  database,
  services,
  logger,
  templateName = config.WHATSAPP_OTP_TEMPLATE_NAME,
  templateLanguage = config.WHATSAPP_OTP_TEMPLATE_LANGUAGE,
  phoneNumberId = config.WHATSAPP_PHONE_NUMBER_ID,
}: WhatsAppServiceOptions) {
  const log = logger?.child({ feature: "whatsapp" });

  /**
   * Sends a verification code with the authentication template and logs
   * that it was sent. The log never holds the code itself.
   */
  async function sendVerificationCode(
    message: VerificationCodeMessage,
  ): Promise<WhatsAppSendResult> {
    if (!services.whatsapp) {
      return {
        status: "failed",
        code: "UNAVAILABLE",
        message: "WhatsApp is not set up",
      };
    }
    const result = await services.whatsapp.sendTemplate(
      message.phoneNo,
      authenticationTemplate(templateName, templateLanguage, message.code),
    );
    try {
      await whatsappRepository.insertOutgoingMessage(database, {
        waMessageId: result.status === "sent" ? result.messageId : null,
        phoneNo: message.phoneNo,
        userId: message.userId,
        kind: "otp",
        purpose: message.purpose,
        templateName,
        status: result.status === "failed" ? "failed" : "accepted",
        ...(result.status === "failed"
          ? {
              errorCode: result.code,
              errorMetaCode: result.metaCode,
              errorMessage: result.message.slice(0, 500),
            }
          : {}),
      });
    } catch (error) {
      // The code went out; a missing log line must not fail the learner.
      log?.warn({ err: error }, "Could not record a WhatsApp code message");
    }
    return result;
  }

  /**
   * How the newest WhatsApp code to this number for this account is doing,
   * or null when none was sent in the last `withinMinutes`.
   */
  async function latestCodeStatus(query: {
    userId: string;
    phoneNo: string;
    withinMinutes: number;
  }): Promise<CodeDeliveryStatus | null> {
    const row = await whatsappRepository.findLatestCodeMessage(database, {
      userId: query.userId,
      phoneNo: query.phoneNo,
      since: new Date(Date.now() - query.withinMinutes * 60_000),
    });
    return row
      ? {
          channel: "whatsapp",
          status: row.status,
          errorCode: row.errorCode,
          sentAt: row.createdAt,
        }
      : null;
  }

  /** Stores a (signature-checked) webhook delivery; returns its id. */
  async function storeWebhookEvent(
    payload: Record<string, unknown>,
  ): Promise<string> {
    return await whatsappRepository.insertWebhookEvent(database, payload);
  }

  async function applyStatus(
    executor: Parameters<typeof whatsappRepository.applyStatus>[0],
    status: WebhookStatus,
  ) {
    await whatsappRepository.applyStatus(executor, {
      waMessageId: status.waMessageId,
      status: status.status,
      at: status.at,
      ...(status.status === "failed"
        ? {
            errorCode: mapWhatsAppError(status.errorMetaCode),
            errorMetaCode: status.errorMetaCode,
            errorMessage: status.errorMessage?.slice(0, 500),
          }
        : {}),
    });
  }

  /** Applies one stored event: delivery statuses, then incoming messages. */
  async function applyEvent(
    executor: Parameters<typeof whatsappRepository.applyStatus>[0],
    payload: Record<string, unknown>,
  ) {
    const read = readWebhookPayload(payload);
    for (const change of read) {
      if (phoneNumberId && change.phoneNumberId !== phoneNumberId) continue;
      for (const status of change.statuses) {
        await applyStatus(executor, status);
      }
      for (const incoming of change.messages) {
        const inserted = await whatsappRepository.insertIncomingMessage(
          executor,
          incoming,
        );
        if (!inserted) continue;
        await whatsappRepository.touchContact(executor, {
          phoneNo: incoming.phoneNo,
          profileName: change.profileNames.get(incoming.phoneNo) ?? null,
          incomingAt: incoming.at,
          optOut: isOptOutText(incoming.body),
          optIn: isOptInText(incoming.body),
        });
      }
    }
  }

  /**
   * Processes one stored event, unless another server already has it.
   * Returns whether it was processed now.
   */
  async function processWebhookEvent(id: string): Promise<boolean> {
    try {
      return await database.transaction().execute(async (transaction) => {
        const event = await whatsappRepository.lockWebhookEvent(
          transaction,
          id,
        );
        if (!event) return false;
        await applyEvent(transaction, event.payload);
        await whatsappRepository.markWebhookEventProcessed(transaction, id);
        return true;
      });
    } catch (error) {
      log?.warn({ err: error, eventId: id }, "WhatsApp webhook event failed");
      await whatsappRepository
        .markWebhookEventFailed(
          database,
          id,
          error instanceof Error ? error.message : String(error),
        )
        .catch(() => undefined);
      return false;
    }
  }

  /**
   * Picks up events the request path did not finish (a restart, a
   * failure), oldest first. Returns how many were processed.
   */
  async function processPendingEvents(
    options: { olderThanMs?: number; limit?: number } = {},
  ): Promise<number> {
    const receivedBefore = new Date(Date.now() - (options.olderThanMs ?? 0));
    const ids = await database.transaction().execute(async (transaction) =>
      (
        await whatsappRepository.lockPendingWebhookEvents(transaction, {
          limit: options.limit ?? 100,
          receivedBefore,
          maxAttempts: WEBHOOK_EVENT_MAX_ATTEMPTS,
        })
      ).map((event) => event.id),
    );
    let processed = 0;
    for (const id of ids) {
      if (await processWebhookEvent(id)) processed += 1;
    }
    return processed;
  }

  /**
   * Deletes stored webhook deliveries past 30 days and message records
   * past a year.
   */
  async function purgeOldEvents(
    now = new Date(),
  ): Promise<{ events: number; messages: number }> {
    const daysAgo = (days: number) =>
      new Date(now.getTime() - days * 86_400_000);
    const events = await whatsappRepository.purgeWebhookEvents(
      database,
      daysAgo(WEBHOOK_EVENT_RETENTION_DAYS),
    );
    const messages = await whatsappRepository.purgeMessages(
      database,
      daysAgo(MESSAGE_RETENTION_DAYS),
    );
    return { events, messages };
  }

  return {
    sendVerificationCode,
    latestCodeStatus,
    storeWebhookEvent,
    processWebhookEvent,
    processPendingEvents,
    purgeOldEvents,
  };
}

export type WhatsAppService = ReturnType<typeof createWhatsAppService>;
