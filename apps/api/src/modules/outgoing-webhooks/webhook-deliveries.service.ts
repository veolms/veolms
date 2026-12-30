import {
  WEBHOOK_RESEND_LIMIT,
  type ResendFailedWebhooksRequest,
  type ResendFailedWebhooksResult,
  type WebhookDelivery,
  type WebhookDeliveryList,
  type WebhookDeliveryListQuery,
  type WebhookDeliverySummary,
  type WebhookEventType,
  type WebhookFailure,
} from "@veolms/contracts";
import { withPrimary, type Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import { AppError } from "../../lib/errors.ts";
import type { AddressCheck } from "../../lib/public-address.ts";
import { decodeCursor, encodeCursor } from "../../lib/time-cursor.ts";
import { webhookAddressCheck } from "./webhook-address.ts";
import * as repository from "./webhook-deliveries.repository.ts";
import { findEndpoint, lockEndpoint } from "./webhook-endpoints.repository.ts";
import { webhookNotFound } from "./webhook-endpoints.service.ts";
import {
  exampleMessage,
  publicEventId,
  readAcademy,
} from "./webhook-messages.ts";
import { openEndpoint, sendMessage } from "./webhook-send.ts";

function toSummary(row: repository.DeliveryRow): WebhookDeliverySummary {
  return {
    id: row.id,
    eventId: publicEventId(row.event_id),
    eventType: row.event_type as WebhookEventType,
    reason: row.reason,
    status: row.status,
    attemptCount: Number(row.attempt_count),
    nextTryAt: row.status === "waiting" ? row.next_try_at.toISOString() : null,
    responseStatus: row.response_status,
    failure: row.failure as WebhookFailure | null,
    createdAt: row.created_at.toISOString(),
  };
}

/** A webhook's log, test messages and sending again. */
export function createWebhookDeliveriesService({
  database,
  config,
  logger,
  addressCheck = webhookAddressCheck(
    config.OUTGOING_WEBHOOKS_ALLOW_PRIVATE_NETWORK,
  ),
}: {
  database: Kysely<Database>;
  config: {
    OUTGOING_WEBHOOKS_ENABLED: boolean;
    OUTGOING_WEBHOOKS_ALLOW_PRIVATE_NETWORK: boolean;
  };
  logger: FastifyBaseLogger;
  addressCheck?: AddressCheck;
}) {
  async function findRow(id: string) {
    const row = await repository.findDelivery(database, id);
    if (!row) {
      throw new AppError(
        404,
        "WEBHOOK_MESSAGE_NOT_FOUND",
        "This message does not exist. Messages are kept for 30 days.",
      );
    }
    return row;
  }

  const get = (id: string): Promise<WebhookDelivery> =>
    withPrimary(async () => {
      const row = await findRow(id);
      const attempts = await repository.listAttempts(database, id);
      const isDone = row.status !== "waiting" && row.status !== "sending";
      const withContacts =
        (isDone ? row.sent_contact_details : null) ?? row.send_contact_details;
      return {
        ...toSummary(row),
        endpointId: row.endpoint_id,
        message: (withContacts ? row.body : row.body_without_contacts) ?? "",
        attempts: attempts.map((attempt) => ({
          id: attempt.id,
          startedAt: attempt.started_at.toISOString(),
          durationMs: attempt.duration_ms,
          responseStatus: attempt.response_status,
          failure: attempt.failure as WebhookFailure | null,
          responseText: attempt.response_text,
          sentContactDetails: attempt.sent_contact_details,
        })),
      };
    });

  return {
    get,

    async list(
      endpointId: string,
      query: WebhookDeliveryListQuery,
    ): Promise<WebhookDeliveryList> {
      return await withPrimary(async () => {
        if (!(await findEndpoint(database, endpointId))) {
          throw webhookNotFound();
        }
        const rows = await repository.listDeliveries(
          database,
          endpointId,
          query,
          decodeCursor(query.cursor),
          query.limit + 1,
        );
        const page = rows.slice(0, query.limit);
        const last = page.at(-1);
        return {
          deliveries: page.map(toSummary),
          nextCursor:
            rows.length > query.limit && last
              ? encodeCursor(last.created_at, last.id)
              : null,
        };
      });
    },

    /**
     * Sends an example at once, also while the webhook is off. One try,
     * which says nothing about the webhook's health.
     */
    async test(
      endpointId: string,
      type: WebhookEventType,
      actorId: string,
    ): Promise<WebhookDelivery> {
      if (!config.OUTGOING_WEBHOOKS_ENABLED) {
        throw new AppError(
          409,
          "WEBHOOKS_DISABLED",
          "Sending webhooks is switched off on this server.",
        );
      }
      const endpoint = await withPrimary(() =>
        findEndpoint(database, endpointId),
      );
      if (!endpoint) throw webhookNotFound();
      const target = openEndpoint(endpoint);
      if (!target) {
        throw new AppError(
          409,
          "WEBHOOK_SECRET_UNREADABLE",
          "The saved address or secret can no longer be read. Paste the address again and renew the secret.",
        );
      }
      const example = exampleMessage(
        type,
        await readAcademy(database),
        new Date(),
      );
      const sentContactDetails = endpoint.send_contact_details;
      const answer = await sendMessage({
        target,
        eventId: example.eventId,
        type,
        body: sentContactDetails ? example.body : example.bodyWithoutContacts,
        check: addressCheck,
      });
      const id = await repository.insertTest(database, {
        ...example,
        endpointId,
        type,
        answer,
        sentContactDetails,
      });
      logger.info(
        {
          webhookId: endpointId,
          actorId,
          deliveryId: id,
          host: endpoint.host,
          status: answer.status,
          failure: answer.failure,
          durationMs: answer.durationMs,
        },
        "Webhook test sent",
      );
      return await get(id);
    },

    /** The same event and text again, to the present address. */
    async resend(id: string, actorId: string): Promise<WebhookDelivery> {
      const row = await withPrimary(() => findRow(id));
      if (row.reason === "test") {
        throw new AppError(
          409,
          "WEBHOOK_TEST_NOT_RESENT",
          "This was a test message. Send a new test instead.",
        );
      }
      const queuedId = await database.transaction().execute(async (trx) => {
        // The webhook first, as everywhere, or two people could deadlock.
        if (!(await lockEndpoint(trx, row.endpoint_id))) {
          throw webhookNotFound();
        }
        return await repository.insertResend(trx, row);
      });
      logger.info(
        { webhookId: row.endpoint_id, actorId, deliveryId: queuedId },
        "Webhook message queued again",
      );
      return await get(queuedId);
    },

    async resendFailed(
      endpointId: string,
      period: ResendFailedWebhooksRequest,
      actorId: string,
    ): Promise<ResendFailedWebhooksResult> {
      const queued = await database.transaction().execute(async (trx) => {
        if (!(await lockEndpoint(trx, endpointId))) throw webhookNotFound();
        return await repository.insertResends(
          trx,
          endpointId,
          { from: new Date(period.from), to: new Date(period.to) },
          WEBHOOK_RESEND_LIMIT,
        );
      });
      logger.info(
        { webhookId: endpointId, actorId, queued },
        "Failed webhook messages queued again",
      );
      return { queued, more: queued === WEBHOOK_RESEND_LIMIT };
    },
  };
}

export type WebhookDeliveriesService = ReturnType<
  typeof createWebhookDeliveriesService
>;
