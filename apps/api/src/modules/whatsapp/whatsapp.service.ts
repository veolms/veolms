import type {
  Database,
  DatabaseExecutor,
  WhatsAppMessageStatus,
} from "@veolms/database";
import {
  type AppServices,
  authenticationTemplate,
  mapWhatsAppError,
  WHATSAPP_OPT_OUT_PAYLOAD,
  type WhatsAppSendResult,
} from "@veolms/services";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import { config } from "../../config.ts";
import * as whatsappRepository from "./whatsapp.repository.ts";
import {
  isOptInText,
  isOptOutText,
  readPreferences,
  readTemplateEvents,
  readWebhookPayload,
  type WebhookStatus,
  type WebhookTemplateEvent,
} from "./whatsapp.webhook-payload.ts";

/** Meta: the person turned marketing messages off. */
const MARKETING_OPTED_OUT = 131050;

/**
 * What another module wants to hear of from Meta's deliveries. Each call is
 * part of the delivery's own transaction.
 */
export interface WhatsAppEventListener {
  messageStatus(
    executor: DatabaseExecutor,
    status: WebhookStatus,
  ): Promise<void>;
  /** The person wrote or tapped a button. */
  reply(
    executor: DatabaseExecutor,
    reply: { phoneNo: string; at: Date },
  ): Promise<void>;
  /** The person asked for no more offers. */
  stopped(
    executor: DatabaseExecutor,
    stop: { phoneNo: string; at: Date },
  ): Promise<void>;
  templateEvent(
    executor: DatabaseExecutor,
    event: WebhookTemplateEvent,
  ): Promise<void>;
}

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
  /** Our messaging account; template events of others are ignored. */
  businessAccountId?: string | undefined;
  /** Given where deliveries are processed. */
  listener?: WhatsAppEventListener | undefined;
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
  businessAccountId = config.WHATSAPP_BUSINESS_ACCOUNT_ID,
  listener,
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
        await listener?.messageStatus(executor, status);
        if (status.errorMetaCode === MARKETING_OPTED_OUT) {
          const phoneNo = await whatsappRepository.findMessagePhone(
            executor,
            status.waMessageId,
          );
          if (phoneNo) await stopOffers(executor, phoneNo, status.at);
        }
      }
      for (const incoming of change.messages) {
        const inserted = await whatsappRepository.insertIncomingMessage(
          executor,
          incoming,
        );
        if (!inserted) continue;
        const optOut =
          incoming.buttonPayload === WHATSAPP_OPT_OUT_PAYLOAD ||
          isOptOutText(incoming.body);
        await whatsappRepository.touchContact(executor, {
          phoneNo: incoming.phoneNo,
          profileName: change.profileNames.get(incoming.phoneNo) ?? null,
          incomingAt: incoming.at,
          optOut,
          optIn: isOptInText(incoming.body),
        });
        await listener?.reply(executor, {
          phoneNo: incoming.phoneNo,
          at: incoming.at,
        });
        if (optOut) {
          await listener?.stopped(executor, {
            phoneNo: incoming.phoneNo,
            at: incoming.at,
          });
        }
      }
    }
    for (const preference of readPreferences(payload)) {
      if (phoneNumberId && preference.phoneNumberId !== phoneNumberId) {
        continue;
      }
      if (preference.value === "stop") {
        await stopOffers(executor, preference.phoneNo, preference.at);
      } else {
        await whatsappRepository.resumeMarketing(
          executor,
          preference.phoneNo,
          preference.at,
        );
      }
    }
    for (const event of readTemplateEvents(payload)) {
      if (businessAccountId && event.businessAccountId === businessAccountId) {
        await listener?.templateEvent(executor, event);
      }
    }
  }

  async function stopOffers(
    executor: DatabaseExecutor,
    phoneNo: string,
    at: Date,
  ) {
    await whatsappRepository.setMarketingConsent(executor, {
      phoneNo,
      agreed: false,
      at,
    });
    await listener?.stopped(executor, { phoneNo, at });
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
