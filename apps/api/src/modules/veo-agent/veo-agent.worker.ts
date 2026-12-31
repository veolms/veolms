import type { Database } from "@veolms/database";
import { captureBackgroundScope, runBackgroundScopes } from "@veolms/api-core";
import type { FastifyBaseLogger } from "fastify";
import { sql, type Kysely } from "kysely";

import { createOutboxService } from "../../events/outbox.service.ts";
import { AppError } from "../../lib/errors.ts";
import * as jobs from "./veo-agent.jobs.repository.ts";
import { remindOfIdleTakeovers } from "./veo-agent.takeover-notices.ts";

/** Picks up what a stopped server left, and what is due again. */
const POLL_MS = 2_000;
/** A server holds a message this long; it renews while it works. */
const LEASE_MS = 30_000;
const HEARTBEAT_MS = 10_000;
/** Read at once by one server, and by all of them together. */
const PER_SERVER = 6;
const TOGETHER = 12;
/** Waits before the next try, by how many there were. */
const RETRY_IN_MS = [1_000, 5_000];
const MAX_ATTEMPTS = RETRY_IN_MS.length + 1;
/** Admins hear of it when more than this part of the messages fail. */
const ALERT_ABOVE = 0.05;
const ALERT_MINUTES = 15;
const CHECK_MS = 60_000;

/**
 * Tells the admins when too many messages could not be read lately: once for
 * each quarter of an hour it goes on, however many servers look.
 */
export async function checkVeoAgentHealth(
  database: Kysely<Database>,
  now = new Date(),
) {
  const { total, failed } = await jobs.countRecent(database, ALERT_MINUTES);
  if (failed <= total * ALERT_ABOVE) return false;
  const quarter = Math.floor(now.getTime() / (ALERT_MINUTES * 60_000));
  return await database.transaction().execute((trx) =>
    createOutboxService().publish(trx, {
      type: "veo_agent.failing",
      version: 1,
      dedupeKey: `veo_agent.failing:${quarter}`,
      occurredAt: now,
      payload: { failed, total, minutes: ALERT_MINUTES },
    }),
  );
}

export interface VeoAgentWorkerDeps {
  database: Kysely<Database>;
  /** Reads the message and answers; safe to run again after a failure. */
  read: (job: jobs.HeldJob) => Promise<void>;
  /** Every try failed: the person is told. */
  giveUp: (job: jobs.HeldJob) => Promise<void>;
  /** Whether the agent is on: while it is off nothing is read. */
  isOn: () => boolean;
  logger: Pick<FastifyBaseLogger, "error" | "warn">;
  leaseMs?: number;
  pollMs?: number;
}

/**
 * Reads the messages people send to the Veo Agent, each chat's in order. Any
 * API server may read any message: it is held with a lease, so one server
 * reads it, and another goes on with it when that one stops.
 */
export function startVeoAgentWorker(deps: VeoAgentWorkerDeps) {
  const { database, logger } = deps;
  const leaseMs = deps.leaseMs ?? LEASE_MS;
  const running = new Set<Promise<void>>();
  const again = new Set<ReturnType<typeof setTimeout>>();
  let stopping = false;

  async function work(job: jobs.HeldJob) {
    const heartbeat = setInterval(
      () => void jobs.renew(database, job, leaseMs).catch(() => undefined),
      Math.min(HEARTBEAT_MS, leaseMs / 3),
    );
    try {
      // Stopped too often in the middle of it: it may be what stops us.
      if (job.attempts > MAX_ATTEMPTS) throw new Error("tried too often");
      await deps.read(job);
      await jobs.release(database, job, { status: "done" });
    } catch (error) {
      const errorCode =
        error instanceof AppError ? error.code : "VEO_AGENT_FAILED";
      logger.warn({ err: error, job: job.id }, "veo-agent message failed");
      const retryInMs = RETRY_IN_MS[job.attempts - 1];
      if (retryInMs !== undefined) {
        await jobs.release(database, job, {
          status: "queued",
          errorCode,
          retryInMs,
        });
        later(retryInMs);
      } else {
        await deps.giveUp(job).catch((failed) => {
          logger.warn({ err: failed }, "veo-agent could not say it failed");
        });
        await jobs.release(database, job, { status: "failed", errorCode });
      }
    } finally {
      clearInterval(heartbeat);
    }
  }

  function later(ms: number) {
    const scope = captureBackgroundScope();
    const timer = setTimeout(() => {
      again.delete(timer);
      void scope.run(pump);
    }, ms + 50);
    timer.unref?.();
    again.add(timer);
  }

  /** Being taken now, by scope; true when asked to look once more after. */
  const taking = new Map<string, boolean>();

  /** Looks for messages, one look at a time: many may be saved at once. */
  async function pump(): Promise<void> {
    // Switched off: what waits is read once it is on again.
    if (!deps.isOn()) return;
    const { key } = captureBackgroundScope();
    if (taking.has(key)) {
      taking.set(key, true);
      return;
    }
    do {
      taking.set(key, false);
      await take();
    } while (taking.get(key) && !stopping);
    taking.delete(key);
  }

  /** Takes messages until there are none, or enough are being read. */
  async function take(): Promise<void> {
    try {
      while (!stopping && running.size < PER_SERVER) {
        const job = await jobs.claim(database, TOGETHER, leaseMs);
        if (!job) return;
        const scope = captureBackgroundScope();
        const done = work(job)
          .catch((error) => {
            // The lease runs out and the message is read again.
            logger.error(
              { err: error, job: job.id },
              "veo-agent worker failed",
            );
          })
          .finally(() => {
            running.delete(done);
            // The next message of this chat waited for this one.
            void scope.run(pump);
          });
        running.add(done);
      }
    } catch (error) {
      if (!stopping) logger.error({ err: error }, "veo-agent worker failed");
    }
  }

  let polling: Promise<unknown> | null = null;
  const timer = setInterval(() => {
    if (polling || stopping) return;
    polling = runBackgroundScopes("veo-agent", pump, {
      table: "veo_agent_jobs",
      due: sql`status in ('queued', 'running')`,
    })
      .catch((error) => {
        logger.error({ err: error }, "veo-agent worker failed");
      })
      .finally(() => {
        polling = null;
      });
  }, deps.pollMs ?? POLL_MS);
  timer.unref?.();

  let checking: Promise<unknown> | null = null;
  const checks = setInterval(() => {
    if (checking || stopping) return;
    checking = runBackgroundScopes("veo-agent-health", async () => {
      await checkVeoAgentHealth(database);
      await remindOfIdleTakeovers(database);
      await jobs.deleteOld(database);
    })
      .catch((error) => {
        logger.error({ err: error }, "veo-agent health check failed");
      })
      .finally(() => {
        checking = null;
      });
  }, CHECK_MS);
  checks.unref?.();

  return {
    /** A message is there to read, now or in a moment: do not wait long. */
    wake: (inMs = 0) => (inMs > 0 ? later(inMs) : void pump()),
    /** Takes nothing new and waits for what is being read. */
    async stop() {
      stopping = true;
      clearInterval(timer);
      clearInterval(checks);
      for (const one of again) clearTimeout(one);
      await Promise.all([polling, checking]);
      await Promise.all(running);
    },
  };
}
