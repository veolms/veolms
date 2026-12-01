import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import type { FastifyBaseLogger } from "fastify";
import {
  SINGLE_USE_ORDER_PROVIDERS,
  type PaymentGateways,
} from "@veolms/contracts";
import type { AccessService } from "../../access/access.service.ts";
import { createAccessService } from "../../access/access.service.ts";
import { createPaymentReconciliationService } from "../payments/payment-reconciliation.service.ts";
import * as paymentRepo from "../payments/payment.repository.ts";
import { createGatewayPaymentCheck } from "../payments/gateway-payment-check.ts";
import { createExtraPaymentRefundService } from "../payments/extra-payment-refund.service.ts";
import { mapWithConcurrency } from "../../../lib/concurrency.ts";
import { config } from "../../../config.ts";

export interface PaymentRecoveryWorkerOptions {
  database: Kysely<Database>;
  paymentGateways: PaymentGateways;
  accessService?: AccessService;
  logger?: FastifyBaseLogger;
  /** Minimum age in minutes before a stale payment is queried against the gateway. Default: 5 */
  staleAfterMinutes?: number;
  /**
   * Age in hours after which an unresolved payment gets one final gateway
   * check and is then closed as abandoned. Default: 24
   */
  maxAgeHours?: number;
  /**
   * Max stale payments processed in one tick. Without this, a backlog of N
   * (gateway outage, traffic spike) makes a single tick's gateway-call count
   * scale with N. Default: 50
   */
  batchSize?: number;
  /**
   * Max gateway calls in flight at once (see mapWithConcurrency). Default: 5
   */
  concurrency?: number;
  /** See `AUTO_REFUND_EXTRA_PAYMENTS`. */
  autoRefundExtraPayments?: boolean;
}

/**
 * Recovery worker that reconciles stale in-flight payments against the gateway.
 *
 * Run on a schedule (e.g. every 5 minutes). Protects against:
 *   - Webhook server downtime during payment capture
 *   - Client never calling /payments/verify after a successful capture
 *
 * Uses the shared PaymentReconciliationService so fulfillment is always
 * exactly-once, even if recovery and webhook/verify overlap.
 */
export function createPaymentRecoveryWorker({
  database,
  paymentGateways,
  accessService = createAccessService(),
  logger,
  staleAfterMinutes = 5,
  maxAgeHours = 24,
  batchSize = 50,
  concurrency = 5,
  autoRefundExtraPayments = config.AUTO_REFUND_EXTRA_PAYMENTS,
}: PaymentRecoveryWorkerOptions) {
  const reconciliation = createPaymentReconciliationService({
    database,
    accessService,
    autoRefundExtraPayments,
  });
  const extraPaymentRefunds = createExtraPaymentRefundService({
    database,
    paymentGateways,
    logger,
  });
  async function recoverStalePayments(): Promise<{
    recovered: number;
    failed: number;
    skipped: number;
    errors: number;
  }> {
    const log = logger?.child({ job: "payment-recovery-worker" });

    // The gateways asked about: every one that is set up now.
    await paymentGateways.ready?.();
    const providers = paymentGateways.all.map(
      (gateway) => gateway.providerName,
    );
    const singleUseProviders = providers.filter((provider) =>
      SINGLE_USE_ORDER_PROVIDERS.has(provider),
    );

    const staleMinuteCutoff = new Date(
      Date.now() - staleAfterMinutes * 60 * 1000,
    );
    const maxAgeCutoff = new Date(Date.now() - maxAgeHours * 60 * 60 * 1000);

    let recovered = 0;
    let failed = 0;
    let skipped = 0;
    let errors = 0;

    const reconcile = createGatewayPaymentCheck({
      database,
      paymentGateways,
      reconciliation,
      extraPaymentRefunds,
      log,
    });

    // --- 1. Payments still inside the recovery window ----------------------
    //
    // Least-recently-checked first, and every payment that is still open is
    // stamped as checked. The batch used to be "the 50 oldest by created_at"
    // with nothing written for an open payment, so once more than 50
    // abandoned checkouts sat in the window (every dismissed payment modal
    // leaves one for 24 hours) each tick re-read the same 50 and a genuinely
    // captured payment further back was never looked at.
    //
    // Only gateway payments, of the gateways that are set up: a no-cost or
    // manually verified payment has no gateway order, and asking the gateway
    // about one failed on every tick for as long as the row stayed open.
    //
    // A FAILED payment is looked at too, while its order is still unpaid. A
    // gateway order stays payable after a declined attempt, and the buyer
    // usually pays it on the next try in the same window. If that capture's
    // webhook and the browser's confirmation were both lost, nothing ever
    // looked at the row again: money taken, nothing delivered.
    //
    // One of a gateway whose orders are used once (PayGlocal) is looked at
    // whatever became of its order: the buyer may have paid on a later try,
    // and a try that ended as declined can, rarely, still be completed.
    //
    // One of those that could not be asked about is stamped too. A try that
    // was never opened may be unknown to its gateway for good, and a few
    // dozen of them would otherwise be all this ever looked at.
    const stamp = (payment: { id: string }) =>
      database
        .updateTable("payments")
        .set({ updated_at: new Date() })
        .where("id", "=", payment.id)
        .where("status", "in", ["initiated", "processing", "failed"])
        .execute();
    const stampIfSingleUse = async (payment: {
      id: string;
      gateway_provider: string;
    }) => {
      if (!SINGLE_USE_ORDER_PROVIDERS.has(payment.gateway_provider)) return;
      await stamp(payment).catch(() => undefined);
    };
    function listRecent() {
      return database
        .selectFrom("payments")
        .selectAll()
        .where("gateway_provider", "in", providers)
        .where((eb) =>
          eb.or([
            eb("status", "in", ["initiated", "processing"]),
            eb.and([
              eb("status", "=", "failed"),
              eb.exists(
                eb
                  .selectFrom("orders")
                  .select("orders.id")
                  .whereRef("orders.id", "=", "payments.order_id")
                  .where("orders.status", "in", [
                    "pending",
                    "payment_processing",
                    "expired",
                  ]),
              ),
            ]),
            ...(singleUseProviders.length > 0
              ? [
                  eb.and([
                    eb("status", "=", "failed"),
                    eb("gateway_provider", "in", singleUseProviders),
                  ]),
                ]
              : []),
          ]),
        )
        .where("updated_at", "<", staleMinuteCutoff)
        .where("created_at", ">", maxAgeCutoff)
        .orderBy("updated_at", "asc")
        .limit(batchSize)
        .execute();
    }
    const stalePayments = await listRecent();

    log?.info(
      { count: stalePayments.length },
      "Found stale payments for recovery",
    );

    // Bounded concurrency instead of a fully serial loop: caps how many
    // gateway calls are in flight at once instead of either processing one
    // payment at a time (tick duration scales with backlog size) or firing
    // every call at once (Promise.all — unbounded against the gateway).
    await mapWithConcurrency(stalePayments, concurrency, async (payment) => {
      try {
        const outcome = await reconcile(payment);
        if (outcome === "recovered") {
          recovered++;
          return;
        }
        skipped++;
        if (outcome === "open") {
          // Mark as checked so the next tick moves on to other payments.
          await stamp(payment);
        }
      } catch (err: unknown) {
        log?.error(
          { err, paymentId: payment.id },
          "Error recovering stale payment",
        );
        errors++;
        await stampIfSingleUse(payment);
      }
    });

    // --- 2. Payments that have aged out of the window ----------------------
    //
    // These used to fall out of the query above and were never looked at
    // again — a captured-but-unfulfilled payment was dropped silently at 24
    // hours. Each one now gets a final gateway check: fulfilled if the money
    // was captured, otherwise closed as abandoned so it stops being
    // re-examined. A capture that still arrives later is fulfilled by the
    // webhook path, which may claim a failed payment.
    const agedOut = await database
      .selectFrom("payments")
      .selectAll()
      .where("gateway_provider", "in", providers)
      .where("status", "in", ["initiated", "processing"])
      .where("created_at", "<=", maxAgeCutoff)
      .orderBy("updated_at", "asc")
      .limit(batchSize)
      .execute();

    await mapWithConcurrency(agedOut, concurrency, async (payment) => {
      try {
        const outcome = await reconcile(payment);
        if (outcome === "recovered") {
          recovered++;
          return;
        }
        if (outcome !== "open") {
          skipped++;
          return;
        }
        const closed = await paymentRepo.transitionPaymentStatus(
          database,
          payment.id,
          "failed",
          ["initiated", "processing"],
          {
            error_code: "ABANDONED",
            error_description: `No captured payment after ${maxAgeHours} hours.`,
          },
        );
        if (closed) failed++;
        else skipped++;
      } catch (err: unknown) {
        // Left in-flight on purpose: the final check is retried next tick
        // rather than closing a payment whose gateway state is unknown.
        log?.error(
          { err, paymentId: payment.id },
          "Error on the final check of an aged-out payment",
        );
        errors++;
        await stampIfSingleUse(payment);
      }
    });

    log?.info(
      { recovered, failed, skipped, errors },
      "Payment recovery run complete",
    );
    return { recovered, failed, skipped, errors };
  }

  return { recoverStalePayments };
}
