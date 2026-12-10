import type { FastifyBaseLogger } from "fastify";
import { sql, type Kysely } from "kysely";
import type { Database } from "@veolms/database";

import { systemClock, type Clock } from "../../lib/clock.ts";
import { createGamificationService } from "./gamification.service.ts";

export interface GamificationWorkerOptions {
  database: Kysely<Database>;
  logger?: FastifyBaseLogger;
  intervalMs?: number;
  /** How many days back each cycle reads; dedupe makes repeats free. */
  lookbackDays?: number;
  /** How many past weeks/months finalization checks per cycle. */
  finalizeLookback?: number;
  clock?: Clock;
}

/**
 * Awards points from committed learning, quiz and streak rows.
 *
 * There is no second outbox consumer: this worker polls the authoritative
 * tables through the owning modules' read services. That means an award can
 * never be written before the source transaction commits, and the ledger's
 * unique dedupe keys make a repeated or concurrent cycle a no-op.
 *
 * The advisory lock keeps multiple API replicas from doing the same scan.
 */
export class GamificationWorker {
  private readonly database: Kysely<Database>;
  private readonly logger?: FastifyBaseLogger;
  private readonly intervalMs: number;
  private readonly lookbackDays: number;
  private readonly finalizeLookback: number;
  private readonly service: ReturnType<typeof createGamificationService>;
  private timer: NodeJS.Timeout | null = null;
  private initialTimer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private activeCycle: Promise<void> | null = null;

  constructor(options: GamificationWorkerOptions) {
    this.database = options.database;
    this.logger = options.logger;
    this.intervalMs = options.intervalMs ?? 5 * 60 * 1000;
    this.lookbackDays = options.lookbackDays ?? 7;
    this.finalizeLookback = options.finalizeLookback ?? 12;
    this.service =
      options.clock === undefined
        ? createGamificationService({
            database: options.database,
            clock: systemClock,
          })
        : createGamificationService({
            database: options.database,
            clock: options.clock,
          });
  }

  start(): void {
    if (this.timer) return;
    this.logger?.info("Starting Gamification Worker");

    this.initialTimer = setTimeout(() => {
      void this.runCycle();
      // The recurring timer is created only after the first cycle has
      // started, so a stop() before the initial delay leaves no timer.
      this.timer = setInterval(() => {
        void this.runCycle();
      }, this.intervalMs);
      this.timer.unref();
    }, 30_000);
    this.initialTimer.unref();
  }

  async stop(): Promise<void> {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      this.logger?.info("Stopped Gamification Worker");
    }
    // The cycle's own catch logs failures; a rejected cycle must not make
    // stop() reject too.
    await this.activeCycle?.catch(() => {});
  }

  async runCycle(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    const cycle = this.executeCycle();
    this.activeCycle = cycle;
    try {
      await cycle;
    } catch (error) {
      this.logger?.error(
        { err: error, job: "gamification-worker" },
        "Gamification cycle failed",
      );
    } finally {
      if (this.activeCycle === cycle) this.activeCycle = null;
      this.isRunning = false;
    }
  }

  private async executeCycle(): Promise<void> {
    await this.database.connection().execute(async (connection) => {
      const lock = await sql<{ locked: boolean }>`
        select pg_try_advisory_lock(
          hashtext('veolms:gamification-worker')
        ) as locked
      `.execute(connection);
      if (!lock.rows[0]?.locked) return;

      try {
        const result = await this.service.runCycle({
          lookbackDays: this.lookbackDays,
          finalizeLookback: this.finalizeLookback,
        });
        if (result.points > 0 || result.awards > 0 || result.finalized > 0) {
          this.logger?.info(
            { job: "gamification-worker", ...result },
            "Gamification cycle finished",
          );
        }
      } finally {
        await sql`
          select pg_advisory_unlock(
            hashtext('veolms:gamification-worker')
          )
        `.execute(connection);
      }
    });
  }
}
