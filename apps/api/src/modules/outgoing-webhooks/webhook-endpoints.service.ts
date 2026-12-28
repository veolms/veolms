import {
  WEBHOOK_ENDPOINT_LIMIT,
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_EVENT_TYPES,
  type CreateWebhookEndpointRequest,
  type UpdateWebhookEndpointRequest,
  type WebhookEndpoint,
  type WebhookEndpointList,
  type WebhookEndpointSummary,
  type WebhookEndpointWithSecret,
  type WebhookEventType,
  type WebhookEventTypeList,
} from "@veolms/contracts";
import {
  withPrimary,
  type Database,
  type DatabaseExecutor,
} from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import { AppError } from "../../lib/errors.ts";
import { hostOf, type AddressCheck } from "../../lib/public-address.ts";
import { decryptSecret, encryptSecret } from "../../lib/secret-crypto.ts";
import {
  checkWebhookHost,
  parseWebhookAddress,
  webhookAddressCheck,
  WebhookAddressError,
} from "./webhook-address.ts";
import * as repository from "./webhook-endpoints.repository.ts";
import { exampleMessage, readAcademy } from "./webhook-messages.ts";
import { createWebhookSecret } from "./webhook-signature.ts";

/** How long a renewed secret's old one keeps signing. */
const PREVIOUS_SECRET_MS = 24 * 3_600_000;

/** Null when it was encrypted with a key this server does not have. */
export function tryDecrypt(encrypted: string | null): string | null {
  if (encrypted === null) return null;
  try {
    return decryptSecret(encrypted);
  } catch {
    return null;
  }
}

/** What an endpoint's row says once it is trusted again. */
export const NOT_FAILING = {
  failing_since: null,
  failures_in_a_row: 0,
  rest_step: 0,
  resting_until: null,
} as const;

const isoOrNull = (date: Date | null) => date?.toISOString() ?? null;

function toSummary(
  row: repository.CountedWebhookEndpoint,
): WebhookEndpointSummary {
  return {
    id: row.id,
    name: row.name,
    host: row.host,
    eventTypes: row.event_types as WebhookEventType[],
    sendContactDetails: row.send_contact_details,
    state: row.state,
    holdReason: row.hold_reason,
    restingUntil: isoOrNull(row.resting_until),
    failingSince: isoOrNull(row.failing_since),
    lastSuccessAt: isoOrNull(row.last_success_at),
    waitingCount: Number(row.waiting_count),
    failedCount: Number(row.failed_count),
    createdAt: row.created_at.toISOString(),
  };
}

function toEndpoint(row: repository.CountedWebhookEndpoint): WebhookEndpoint {
  const endsAt = row.previous_secret_ends_at;
  return {
    ...toSummary(row),
    address: tryDecrypt(row.address_encrypted),
    previousSecretEndsAt:
      row.previous_secret_encrypted && endsAt && endsAt > new Date()
        ? endsAt.toISOString()
        : null,
  };
}

export function webhookNotFound(): AppError {
  return new AppError(404, "WEBHOOK_NOT_FOUND", "This webhook does not exist.");
}

/**
 * Adding, changing and switching webhooks (Platform > Webhooks). Reads go to
 * the primary: they follow a save by a moment.
 */
export function createWebhookEndpointsService({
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
  async function checkAddress(value: string) {
    try {
      const url = parseWebhookAddress(
        value,
        config.OUTGOING_WEBHOOKS_ALLOW_PRIVATE_NETWORK,
      );
      await checkWebhookHost(url, addressCheck);
      return { address_encrypted: encryptSecret(url.href), host: hostOf(url) };
    } catch (error) {
      if (!(error instanceof WebhookAddressError)) throw error;
      throw new AppError(400, "WEBHOOK_ADDRESS_NOT_ALLOWED", error.message);
    }
  }

  async function get(id: string): Promise<WebhookEndpoint> {
    const row = await withPrimary(() => repository.findEndpoint(database, id));
    if (!row) throw webhookNotFound();
    return toEndpoint(row);
  }

  /** Changes one webhook with its row locked, then returns it as it is. */
  async function change(
    id: string,
    actorId: string,
    what: string,
    work: (
      transaction: DatabaseExecutor,
      row: repository.WebhookEndpointRow,
    ) => Promise<void>,
  ): Promise<void> {
    await database.transaction().execute(async (trx) => {
      const row = await repository.lockEndpoint(trx, id);
      if (!row) throw webhookNotFound();
      await work(trx, row);
    });
    logger.info({ webhookId: id, actorId, change: what }, "Webhook changed");
  }

  return {
    get,

    async list(): Promise<WebhookEndpointList> {
      const rows = await withPrimary(() => repository.listEndpoints(database));
      return {
        webhooks: rows.map(toSummary),
        enabled: config.OUTGOING_WEBHOOKS_ENABLED,
      };
    },

    async create(
      input: CreateWebhookEndpointRequest,
      actorId: string,
    ): Promise<WebhookEndpointWithSecret> {
      const secret = createWebhookSecret();
      const id = await repository.insertEndpoint(
        database,
        {
          name: input.name,
          ...(await checkAddress(input.address)),
          event_types: input.eventTypes,
          send_contact_details: input.sendContactDetails,
          secret_encrypted: encryptSecret(secret),
          created_by: actorId,
        },
        WEBHOOK_ENDPOINT_LIMIT,
      );
      if (!id) {
        throw new AppError(
          409,
          "WEBHOOK_LIMIT_REACHED",
          `You can have ${WEBHOOK_ENDPOINT_LIMIT} webhooks. Delete one you no longer use first.`,
        );
      }
      logger.info({ webhookId: id, actorId, change: "added" }, "Webhook added");
      return { ...(await get(id)), secret };
    },

    async update(
      id: string,
      input: UpdateWebhookEndpointRequest,
      actorId: string,
    ): Promise<WebhookEndpoint> {
      const address =
        input.address === undefined ? null : await checkAddress(input.address);
      await change(
        id,
        actorId,
        Object.keys(input).join(", "),
        async (trx, row) => {
          const isNewAddress =
            address !== null &&
            tryDecrypt(row.address_encrypted) !==
              tryDecrypt(address.address_encrypted);
          await repository.updateEndpoint(trx, id, {
            updated_by: actorId,
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.sendContactDetails === undefined
              ? {}
              : { send_contact_details: input.sendContactDetails }),
            ...(input.eventTypes ? { event_types: input.eventTypes } : {}),
            // The failures were the old address's.
            ...(isNewAddress ? { ...address, ...NOT_FAILING } : {}),
          });
          if (input.eventTypes) {
            await repository.cancelWaiting(trx, id, input.eventTypes);
          }
          if (isNewAddress) await repository.sendWaitingNow(trx, id);
        },
      );
      return await get(id);
    },

    async remove(id: string, actorId: string): Promise<void> {
      await change(id, actorId, "deleted", async (trx) => {
        await repository.updateEndpoint(trx, id, {
          updated_by: actorId,
          deleted_at: new Date(),
          address_encrypted: null,
          secret_encrypted: null,
          previous_secret_encrypted: null,
        });
        await repository.cancelWaiting(trx, id);
      });
    },

    async turnOff(id: string, actorId: string): Promise<WebhookEndpoint> {
      await change(id, actorId, "turned off", (trx) =>
        repository.updateEndpoint(trx, id, {
          updated_by: actorId,
          state: "off",
          hold_reason: null,
          held_at: null,
        }),
      );
      return await get(id);
    },

    async turnOn(
      id: string,
      waiting: "send" | "skip",
      actorId: string,
    ): Promise<WebhookEndpoint> {
      await change(id, actorId, "turned on", async (trx, row) => {
        if (tryDecrypt(row.address_encrypted) === null) {
          throw new AppError(
            409,
            "WEBHOOK_ADDRESS_UNREADABLE",
            "The saved address can no longer be read. Edit the webhook and paste the address again.",
          );
        }
        if (tryDecrypt(row.secret_encrypted) === null) {
          throw new AppError(
            409,
            "WEBHOOK_SECRET_UNREADABLE",
            "The saved secret can no longer be read. Renew the secret first.",
          );
        }
        await repository.updateEndpoint(trx, id, {
          updated_by: actorId,
          state: "on",
          hold_reason: null,
          held_at: null,
          ...NOT_FAILING,
        });
        if (waiting === "skip") {
          // In this order: an event being prepared right now is waited for,
          // and its message is then among those cancelled.
          await repository.forgetUnpreparedEvents(trx, id);
          await repository.cancelWaiting(trx, id);
        } else {
          await repository.sendWaitingNow(trx, id);
        }
      });
      return await get(id);
    },

    /** The old secret keeps signing too, for a day. */
    async renewSecret(
      id: string,
      actorId: string,
    ): Promise<WebhookEndpointWithSecret> {
      const secret = createWebhookSecret();
      await change(id, actorId, "secret renewed", async (trx, row) => {
        const isReadable = tryDecrypt(row.secret_encrypted) !== null;
        await repository.updateEndpoint(trx, id, {
          updated_by: actorId,
          secret_encrypted: encryptSecret(secret),
          previous_secret_encrypted: isReadable ? row.secret_encrypted : null,
          previous_secret_ends_at: isReadable
            ? new Date(Date.now() + PREVIOUS_SECRET_MS)
            : null,
        });
      });
      return { ...(await get(id)), secret };
    },

    async stopPreviousSecret(
      id: string,
      actorId: string,
    ): Promise<WebhookEndpoint> {
      await change(id, actorId, "old secret stopped", (trx) =>
        repository.updateEndpoint(trx, id, {
          updated_by: actorId,
          previous_secret_encrypted: null,
          previous_secret_ends_at: null,
        }),
      );
      return await get(id);
    },

    async eventTypes(): Promise<WebhookEventTypeList> {
      const academy = await readAcademy(database);
      return {
        types: WEBHOOK_EVENT_TYPES.map((type) => ({
          type,
          ...WEBHOOK_EVENT_LABELS[type],
          example: JSON.stringify(
            JSON.parse(exampleMessage(type, academy, new Date()).body),
            null,
            2,
          ),
        })),
      };
    },
  };
}

export type WebhookEndpointsService = ReturnType<
  typeof createWebhookEndpointsService
>;
