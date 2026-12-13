import { runBackgroundPass, runBackgroundScopes } from "@veolms/api-core";
import type { Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import {
  APPROVAL_LAG_ALERT_MINUTES,
  approveDueCommissions,
  flagHighRefundRates,
  purgeOldClicks,
  purgeOldPayoutDetails,
  readAffiliateHealth,
  reconcileCommissions,
  remindOverduePayouts,
  suspendClosedAccounts,
} from "./affiliate-commissions.service.ts";

const APPROVAL_PASS = "affiliate-commission-approval";
const DAILY_PASS = "affiliate-daily";
const APPROVAL_INTERVAL_MS = 15 * 60 * 1000;
const DAILY_CHECK_INTERVAL_MS = 60 * 60 * 1000;
/** The daily work starts at 22:00 UTC (03:30 in India), a quiet hour. */
const DAILY_HOUR_UTC = 22;

/**
 * The affiliate program's background work (PRD section 14.2), in process
 * like the other pollers: commissions approved every 15 minutes; once a
 * day the repair of anything a failure missed, the refund-rate flag, the
 * purge of old clicks, the reminder about payouts open over a week, the
 * suspension of affiliates whose account was closed, and the deletion of
 * payout details past their use. Each approval pass also logs the health
 * numbers, as a warning when approvals are behind. Every instance may run it; every step is safe to
 * repeat.
 */
export class AffiliateCommissionWorker {
  private readonly database: Kysely<Database>;
  private readonly logger?: FastifyBaseLogger;
  private approvalTimer: NodeJS.Timeout | null = null;
  private dailyTimer: NodeJS.Timeout | null = null;
  private firstTimer: NodeJS.Timeout | null = null;
  private active: Promise<void> | null = null;
  private lastDailyRun: string | null = null;

  constructor(options: {
    database: Kysely<Database>;
    logger?: FastifyBaseLogger;
  }) {
    this.database = options.database;
    this.logger = options.logger;
  }

  start(): void {
    if (this.approvalTimer) return;
    this.firstTimer = setTimeout(() => void this.approve(), 60_000);
    this.firstTimer.unref();
    this.approvalTimer = setInterval(
      () => void this.approve(),
      APPROVAL_INTERVAL_MS,
    );
    this.approvalTimer.unref();
    this.dailyTimer = setInterval(
      () => void this.daily(),
      DAILY_CHECK_INTERVAL_MS,
    );
    this.dailyTimer.unref();
  }

  async stop(): Promise<void> {
    for (const timer of [
      this.firstTimer,
      this.approvalTimer,
      this.dailyTimer,
    ]) {
      if (timer) clearTimeout(timer);
    }
    this.firstTimer = this.approvalTimer = this.dailyTimer = null;
    await this.active;
  }

  /** One approval pass; exported for tests and operators. */
  async approve(): Promise<void> {
    await this.run(async () => {
      const result = await runBackgroundPass(APPROVAL_PASS, () =>
        approveDueCommissions(this.database),
      );
      if (result.approved || result.flagged) {
        this.logger?.info(
          { job: APPROVAL_PASS, ...result },
          "Affiliate commissions approved",
        );
      }
      // One line of numbers per pass, to graph and alert on (PRD section
      // 16): clicks, credit by source, sales and reversals in the last hour,
      // and how far approvals are behind.
      const health = await runBackgroundPass(APPROVAL_PASS, () =>
        readAffiliateHealth(this.database),
      );
      if (health.approvalLagMinutes > APPROVAL_LAG_ALERT_MINUTES) {
        this.logger?.warn(
          { job: "affiliate-health", ...health },
          "Affiliate approvals are behind",
        );
      } else {
        this.logger?.info(
          { job: "affiliate-health", ...health },
          "Affiliate health",
        );
      }
    }, APPROVAL_PASS);
  }

  /** The daily work, once per UTC day after DAILY_HOUR_UTC. */
  async daily(now = new Date()): Promise<void> {
    const today = now.toISOString().slice(0, 10);
    if (now.getUTCHours() < DAILY_HOUR_UTC || this.lastDailyRun === today) {
      return;
    }
    this.lastDailyRun = today;
    await this.run(async () => {
      const database = this.database;
      const salesRepaired = await this.dailyStep("reconcile", async () => {
        const repaired = await reconcileCommissions(database, {
          logger: this.logger,
        });
        return repaired.salesRepaired + repaired.reversalsRepaired;
      });
      const flagged = await this.dailyStep("refund-rate", () =>
        flagHighRefundRates(database),
      );
      const purged = await this.dailyStep("purge-clicks", () =>
        purgeOldClicks(database),
      );
      const reminded = await this.dailyStep("overdue-payouts", () =>
        remindOverduePayouts(database),
      );
      const closedAccounts = await this.dailyStep("closed-accounts", () =>
        suspendClosedAccounts(database),
      );
      const detailsPurged = await this.dailyStep("purge-payout-details", () =>
        purgeOldPayoutDetails(database),
      );
      this.logger?.info(
        {
          job: DAILY_PASS,
          repaired: salesRepaired,
          flagged,
          purged,
          reminded,
          closedAccounts,
          detailsPurged,
        },
        "Affiliate daily work done",
      );
    }, DAILY_PASS);
  }

  /**
   * One step of the daily work, once inside each academy (each scope): the
   * steps write rows (outbox events, audit rows, repairs), which only an
   * academy's own pass can. A failing step is logged and the next still
   * runs, so one bad row never stops suspensions or the purge of payout
   * details. Returns the total over the academies, or null if it failed.
   */
  private async dailyStep(
    step: string,
    work: () => Promise<number>,
  ): Promise<number | null> {
    try {
      const counts = await runBackgroundScopes(`${DAILY_PASS}:${step}`, () =>
        work(),
      );
      return counts.reduce((sum, count) => sum + count, 0);
    } catch (error) {
      this.logger?.error(
        { err: error, job: DAILY_PASS, step },
        "Affiliate daily step failed",
      );
      return null;
    }
  }

  private async run(work: () => Promise<void>, job: string): Promise<void> {
    if (this.active) return;
    const cycle = work().catch((error: unknown) => {
      this.logger?.error(
        { err: error, job },
        "Affiliate background work failed",
      );
    });
    this.active = cycle;
    try {
      await cycle;
    } finally {
      if (this.active === cycle) this.active = null;
    }
  }
}
