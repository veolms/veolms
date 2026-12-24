import type {
  Database,
  DatabaseExecutor,
  WhatsAppMessageStatus,
} from "@veolms/database";

import { receiveInbox } from "../whatsapp-chats/chats.inbox.ts";
import { signalWhatsAppStaff } from "../whatsapp-chats/chats.signal.ts";
import {
  type AppServices,
  authenticationTemplate,
  mapWhatsAppError,
  WHATSAPP_OPT_OUT_PAYLOAD,
  type WhatsAppSendResult,
} from "@veolms/services";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely, Transaction } from "kysely";

import { config } from "../../config.ts";
import * as whatsappRepository from "./whatsapp.repository.ts";
import type { MarketingConsent } from "./whatsapp.repository.ts";
import {
  isOptInText,
  isOptOutText,
  saidWords,
  readPreferences,
  readTemplateEvents,
  readWebhookPayload,
  type WebhookIncomingMessage,
  type WebhookPreference,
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
  messageStatuses(
    executor: DatabaseExecutor,
    statuses: readonly WebhookStatus[],
  ): Promise<void>;
  /** These people wrote or tapped a button. */
  replied(
    executor: DatabaseExecutor,
    replies: readonly { phoneNo: string; at: Date }[],
  ): Promise<void>;
  /** These people asked for no more offers. */
  stopped(
    executor: DatabaseExecutor,
    stops: readonly { phoneNo: string; at: Date }[],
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
      await whatsappRepository.insertOutgoingMessages(database, [
        {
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
        },
      ]);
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

  /** Stores (signature-checked) webhook deliveries; returns their ids. */
  async function storeWebhookEvents(
    payloads: readonly Record<string, unknown>[],
  ): Promise<string[]> {
    return await whatsappRepository.insertWebhookEvents(database, payloads);
  }

  /**
   * Applies stored events, oldest first, with one write per kind of news.
   * True when the team's WhatsApp chats changed.
   */
  async function applyEvents(
    executor: Transaction<Database>,
    payloads: readonly Record<string, unknown>[],
  ): Promise<boolean> {
    const ours = <T extends { phoneNumberId: string | null }>(items: T[]) =>
      items.filter(
        (item) => !phoneNumberId || item.phoneNumberId === phoneNumberId,
      );
    const changes = ours(payloads.flatMap(readWebhookPayload));
    const statuses = changes.flatMap((change) => change.statuses);
    // The listener first: a campaign's sender saves its own record of a
    // message and the message log together, so once the first is there the
    // second is too.
    await listener?.messageStatuses(executor, statuses);
    const found = await whatsappRepository.attachReferences(executor, statuses);
    await whatsappRepository.markAnswered(executor, found);
    const moved = await whatsappRepository.applyStatuses(
      executor,
      statuses.map((status) => ({
        waMessageId: status.waMessageId,
        status: status.status,
        at: status.at,
        errorCode: mapWhatsAppError(status.errorMetaCode),
        errorMetaCode: status.errorMetaCode,
        errorMessage: status.errorMessage?.slice(0, 500),
      })),
    );

    const incoming = changes.flatMap((change) =>
      change.messages.map((message) => ({
        ...message,
        profileName: change.profileNames.get(message.phoneNo) ?? null,
      })),
    );
    const added = await whatsappRepository.insertIncomingMessages(
      executor,
      incoming.flatMap(({ type, ...message }) =>
        type === "reaction" ? [] : [{ ...message, type }],
      ),
    );
    const fresh = incoming.filter(
      // A message delivered twice in one go counts once. A reaction is not
      // stored, but is still word from them.
      (message) =>
        message.type === "reaction" || added.delete(message.waMessageId),
    );
    await receiveInbox(executor, fresh);
    await listener?.replied(executor, fresh);

    await applyChoices(executor, statuses, fresh, [
      ...ours(payloads.flatMap(readPreferences)),
    ]);
    for (const event of payloads.flatMap(readTemplateEvents)) {
      if (businessAccountId && event.businessAccountId === businessAccountId) {
        await listener?.templateEvent(executor, event);
      }
    }
    return (
      moved || found.length > 0 || fresh.some((m) => m.type !== "reaction")
    );
  }

  /** Who wants no more offers, and who wants them again. */
  async function applyChoices(
    executor: DatabaseExecutor,
    statuses: readonly WebhookStatus[],
    messages: readonly WebhookIncomingMessage[],
    preferences: readonly WebhookPreference[],
  ) {
    const refused = statuses.filter(
      (status) => status.errorMetaCode === MARKETING_OPTED_OUT,
    );
    const phones = await whatsappRepository.findMessagePhones(
      executor,
      refused.map((status) => status.waMessageId),
    );
    const stops = [
      ...refused.flatMap((status) => {
        const phoneNo = phones.get(status.waMessageId) ?? status.phoneNo;
        return phoneNo ? [{ phoneNo, at: status.at }] : [];
      }),
      ...messages.filter(
        (message) =>
          message.buttonPayload === WHATSAPP_OPT_OUT_PAYLOAD ||
          isOptOutText(saidWords(message)),
      ),
      ...preferences.filter((preference) => preference.value === "stop"),
    ].map(({ phoneNo, at }) => ({ phoneNo, at, agreed: false }));
    const starts = messages
      .filter((message) => isOptInText(saidWords(message)))
      .map(({ phoneNo, at }) => ({ phoneNo, at, agreed: true }));

    const decided = new Map<string, MarketingConsent>();
    const decide = (choice: MarketingConsent) => {
      const known = decided.get(choice.phoneNo);
      if (!known || known.at <= choice.at) decided.set(choice.phoneNo, choice);
    };
    stops.forEach(decide);
    starts.forEach(decide);
    // Turning offers back on in WhatsApp only undoes a stop: it is not a
    // person's first yes.
    const resumed: { phoneNo: string; at: Date }[] = [];
    for (const { phoneNo, at, value } of preferences) {
      if (value !== "resume") continue;
      if (decided.get(phoneNo)?.agreed === false) {
        decide({ phoneNo, at, agreed: true });
      } else {
        resumed.push({ phoneNo, at });
      }
    }
    await whatsappRepository.setMarketingConsents(executor, [
      ...decided.values(),
    ]);
    await whatsappRepository.resumeMarketing(executor, resumed);
    await listener?.stopped(executor, stops);
  }

  /**
   * Processes stored events together, leaving out those another server has.
   * When that fails, each is tried alone, so one that can't be processed does
   * not hold up the rest. Returns how many were processed now.
   */
  async function processWebhookEvents(ids: readonly string[]): Promise<number> {
    if (!ids.length) return 0;
    try {
      let chatsChanged = false;
      const processed = await database
        .transaction()
        .execute(async (transaction) => {
          const events = await whatsappRepository.lockWebhookEvents(
            transaction,
            ids,
          );
          if (!events.length) return 0;
          chatsChanged = await applyEvents(
            transaction,
            events.map((event) => event.payload),
          );
          await whatsappRepository.markWebhookEventsProcessed(
            transaction,
            events.map((event) => event.id),
          );
          return events.length;
        });
      if (chatsChanged) await signalWhatsAppStaff(database, log);
      return processed;
    } catch (error) {
      log?.warn(
        { err: error, events: ids.length, eventId: ids[0] },
        "WhatsApp webhook events failed",
      );
      if (ids.length > 1) {
        let processed = 0;
        for (const id of ids) processed += await processWebhookEvents([id]);
        return processed;
      }
      await whatsappRepository
        .markWebhookEventFailed(
          database,
          ids[0]!,
          error instanceof Error ? error.message : String(error),
        )
        .catch(() => undefined);
      return 0;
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
    return await processWebhookEvents(ids);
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
    storeWebhookEvents,
    processWebhookEvents,
    processPendingEvents,
    purgeOldEvents,
  };
}

export type WhatsAppService = ReturnType<typeof createWhatsAppService>;
