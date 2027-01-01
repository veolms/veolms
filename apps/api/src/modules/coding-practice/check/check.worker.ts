import type { Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";
import { createLearningSignalService } from "../../notifications/learning-signal.service.ts";
import * as repo from "../shared/coding.repository.ts";

const POLL_MS = 15_000;
/** A check is held this long while one server runs it. */
const LEASE_MS = repo.CHECK_LEASE_MS;
const BATCH = 10;
/** After a day without a verdict the attempt is closed as an error. */
const GIVE_UP_MS = 24 * 3600_000;

/** What a pass needs from the database; tests swap it. */
export interface CheckStore {
  /** `received_at`: when the server stored it (not when the learner made it). */
  claim(now: Date): Promise<{ id: string; received_at: Date } | undefined>;
  /** Closes a still-"checking" attempt as an error and tells its learner. */
  giveUp(id: string, now: Date): Promise<void>;
}

export function checkStore(database: Kysely<Database>): CheckStore {
  const signal = createLearningSignalService({ database });
  return {
    claim: (now) =>
      repo.claimCheckingSubmission(database, { leaseMs: LEASE_MS, now }),
    async giveUp(id, now) {
      const row = await repo.failCheck(database, {
        id,
        error: "gave up",
        giveUp: true,
        nextAt: now,
      });
      // Only after the update committed; none when the row finished meanwhile.
      if (row)
        signal.codingChecked(row.user_id, {
          assignmentId: row.assignment_id,
          submissionId: row.id,
          attemptId: row.attempt_id,
        });
    },
  };
}

/**
 * One pass: finishes the "checking" attempts that are due (up to 10), or
 * closes the ones older than a day. Each is claimed just before it runs.
 * Exported for tests, which run it without a timer.
 */
export async function sweepStuckChecks(input: {
  store: CheckStore;
  finish: (submissionId: string) => Promise<void>;
  logger?: Pick<FastifyBaseLogger, "error">;
  now?: () => Date;
  signal?: AbortSignal;
}) {
  const counts = { finished: 0, gaveUp: 0 };
  for (let taken = 0; taken < BATCH && !input.signal?.aborted; taken += 1) {
    const now = input.now?.() ?? new Date();
    const row = await input.store.claim(now);
    if (!row) break;
    try {
      if (now.getTime() - row.received_at.getTime() >= GIVE_UP_MS) {
        await input.store.giveUp(row.id, now);
        counts.gaveUp += 1;
      } else {
        // Never rejects; a failure puts the row back with a back-off.
        await input.finish(row.id);
        counts.finished += 1;
      }
    } catch (error) {
      // The lease runs out and a later pass tries again.
      input.logger?.error(
        { err: error, submissionId: row.id },
        "lab check sweep: could not settle an attempt",
      );
    }
  }
  return counts;
}

/**
 * Finishes lab checks left "checking" by a restart or an outage, every 15
 * seconds. Any API server may run it: rows are claimed with a lease.
 */
export function startCodeCheckWorker(input: {
  database: Kysely<Database>;
  logger: FastifyBaseLogger;
  finish: (submissionId: string) => Promise<void>;
}) {
  const store = checkStore(input.database);
  const stopping = new AbortController();
  let running: Promise<void> | null = null;

  async function pass() {
    try {
      await sweepStuckChecks({
        store,
        finish: input.finish,
        logger: input.logger,
        signal: stopping.signal,
      });
    } catch (error) {
      if (!stopping.signal.aborted)
        input.logger.error({ err: error }, "lab check worker failed");
    } finally {
      running = null;
    }
  }

  const timer = setInterval(() => {
    if (running || stopping.signal.aborted) return;
    running = pass();
  }, POLL_MS);
  timer.unref?.();

  return {
    /** No new pass or row; waits for the one under way. */
    async stop() {
      stopping.abort();
      clearInterval(timer);
      await running;
    },
  };
}
