import { captureBackgroundScope, runBackgroundScopes } from "@veolms/api-core";
import { getDatabasePoolMetrics, type Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import type { AddressCheck } from "../../lib/public-address.ts";
import { prepareWebhookEvents } from "./webhook-prepare.ts";
import {
  claimDeliveries,
  giveBack,
  holdUnreadable,
  saveAnswer,
  type ClaimedDelivery,
} from "./webhook-queue.repository.ts";
import { deleteOldEvents } from "./webhook-upkeep.repository.ts";
import type { WebhookEndpointRow } from "./webhook-endpoints.repository.ts";
import {
  openEndpoint,
  sendMessage,
  type WebhookTarget,
} from "./webhook-send.ts";

/** Messages on their way at once in this process. */
const RUNNING_PER_PROCESS = 10;
/** The process is killed 15 s after it is asked to stop; others stop too. */
const STOP_AFTER_MS = 3_000;
/** Answers come one by one: what they make room for is claimed together. */
const REFILL_AFTER_MS = 250;
/** How long one piece of work lets requests go first, and how often it looks. */
const GIVE_WAY_MS = 2_000;
const GIVE_WAY_LOOK_MS = 25;
const CLEAN_UP_EVERY_MS = 3_600_000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Whether a request of this process waits for a database connection. */
const isDatabaseBusy = () =>
  getDatabasePoolMetrics().some((pool) => pool.waiting > 0);

/**
 * Prepares and sends webhook messages, and deletes old ones. Every API process
 * runs one, every few seconds and safely side by side. It uses one database
 * connection at a time (`oneByOne`), after the requests that wait for one, and
 * none while a receiver is being waited for.
 */
export function createWebhookWorker({
  database,
  logger,
  addressCheck,
  intervalSeconds,
  sends = true,
  isBusy = isDatabaseBusy,
}: {
  database: Kysely<Database>;
  logger: FastifyBaseLogger;
  addressCheck: AddressCheck;
  intervalSeconds: number;
  /** False: only old messages are deleted (OUTGOING_WEBHOOKS_ENABLED). */
  sends?: boolean;
  isBusy?: () => boolean;
}) {
  const sending = new Set<Promise<void>>();
  /** Looking for more to send after messages are done. */
  const refills = new Set<Promise<void>>();
  let isRefillPlanned = false;
  const cutOff = new AbortController();
  let isStopping = false;
  let nextCleanUp = 0;
  let timer: NodeJS.Timeout | undefined;
  let round: Promise<void> | null = null;

  let last: Promise<unknown> = Promise.resolve();
  /** Runs database work after all that was asked for before it. */
  function oneByOne<T>(work: () => Promise<T>): Promise<T> {
    const result = last.then(giveWay).then(work);
    last = result.catch(() => undefined);
    return result;
  }

  /** Not for ever: under steady load messages still go out, only slower. */
  async function giveWay(): Promise<void> {
    const until = Date.now() + GIVE_WAY_MS;
    while (!isStopping && isBusy() && Date.now() < until) {
      await pause(GIVE_WAY_LOOK_MS);
    }
  }

  async function send(
    endpoint: WebhookEndpointRow,
    target: WebhookTarget,
    delivery: ClaimedDelivery,
  ): Promise<void> {
    const withContacts = endpoint.send_contact_details;
    const answer = await sendMessage({
      target,
      eventId: delivery.event_id,
      type: delivery.event_type,
      body: withContacts ? delivery.body : delivery.body_without_contacts,
      check: addressCheck,
      stop: cutOff.signal,
    }).catch(() => null);
    if (!answer) {
      await oneByOne(() => giveBack(database, delivery));
      return;
    }
    const isSaved = await oneByOne(() =>
      saveAnswer(database, endpoint.id, delivery, answer, withContacts),
    );
    logger.info(
      {
        webhookId: endpoint.id,
        deliveryId: delivery.id,
        host: endpoint.host,
        status: answer.status,
        failure: answer.failure,
        durationMs: answer.durationMs,
        ...(isSaved ? {} : { late: true }),
      },
      "Webhook message sent",
    );
  }

  /** Claims for the next webhook; false when there is nothing to do. */
  async function claimAndSend(): Promise<boolean> {
    const free = RUNNING_PER_PROCESS - sending.size;
    if (isStopping || free <= 0) return false;
    const batch = await claimDeliveries(database, free);
    if (!batch) return false;
    const target = openEndpoint(batch.endpoint);
    if (!target) {
      await holdUnreadable(database, batch.endpoint);
      for (const delivery of batch.deliveries) {
        await giveBack(database, delivery);
      }
      return true;
    }
    const scope = captureBackgroundScope();
    for (const delivery of batch.deliveries) {
      const sent = send(batch.endpoint, target, delivery)
        .catch((error: unknown) =>
          // Its claim runs out, and it is sent again.
          logger.error(
            { err: error, deliveryId: delivery.id },
            "A webhook result was not saved",
          ),
        )
        .finally(() => {
          sending.delete(sent);
          if (isStopping || isRefillPlanned) return;
          isRefillPlanned = true;
          const refill = pause(REFILL_AFTER_MS)
            .then(() => {
              isRefillPlanned = false;
              return scope.run(sendDue);
            })
            .catch(logFailure)
            .finally(() => refills.delete(refill));
          refills.add(refill);
        });
      sending.add(sent);
    }
    return true;
  }

  async function sendDue(): Promise<void> {
    while (await oneByOne(claimAndSend));
  }

  async function runRound(): Promise<void> {
    const isCleanUpDue = Date.now() >= nextCleanUp;
    if (!sends && !isCleanUpDue) return;
    await runBackgroundScopes("outgoing-webhooks", async () => {
      while (
        sends &&
        !isStopping &&
        (await oneByOne(() => prepareWebhookEvents(database, logger))) > 0
      );
      if (sends) await sendDue();
      while (
        isCleanUpDue &&
        !isStopping &&
        (await oneByOne(() => deleteOldEvents(database)))
      );
    });
    if (isCleanUpDue) nextCleanUp = Date.now() + CLEAN_UP_EVERY_MS;
  }

  function logFailure(error: unknown): void {
    logger.error({ err: error, job: "outgoing-webhooks" }, "Webhooks failed");
  }

  function schedule(): void {
    if (isStopping) return;
    // Not all processes at the same moment.
    const delay = intervalSeconds * 1_000 * (0.8 + Math.random() * 0.4);
    timer = setTimeout(() => {
      round = runRound()
        .catch(logFailure)
        .finally(() => {
          round = null;
          schedule();
        });
    }, delay);
    timer.unref();
  }

  return {
    start: schedule,

    /** One round, and all it sends: for tests. */
    async runUntilIdle(): Promise<void> {
      await runRound();
      while (sending.size + refills.size > 0) {
        await Promise.all([...sending, ...refills]);
      }
    },

    /**
     * Claims nothing more, gives what is on its way a moment to finish,
     * then cuts it off and puts it back to be sent again.
     */
    async stop(): Promise<void> {
      isStopping = true;
      clearTimeout(timer);
      let wait: NodeJS.Timeout | undefined;
      await Promise.race([
        Promise.all([round, ...sending]),
        new Promise((resolve) => {
          wait = setTimeout(resolve, STOP_AFTER_MS);
        }),
      ]);
      clearTimeout(wait);
      cutOff.abort();
      await round;
      await Promise.all([...sending, ...refills]);
    },
  };
}
