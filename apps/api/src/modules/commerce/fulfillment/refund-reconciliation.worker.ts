import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import type { FastifyBaseLogger } from "fastify";
import type { GatewayRefundDetails, PaymentGateways } from "@veolms/contracts";
import * as refundRepo from "../refunds/refund.repository.ts";
import * as orderRepo from "../orders/order.repository.ts";
import * as paymentRepo from "../payments/payment.repository.ts";
import { createCourseAccessService } from "../shared/course-access.service.ts";
import { mapWithConcurrency } from "../../../lib/concurrency.ts";
import { createOutboxService } from "../../../events/outbox.service.ts";
import { settleExtraPaymentRefund } from "../payments/extra-payment-refund.service.ts";
import { SURPLUS_CAPTURE_ERROR_CODE } from "../payments/surplus-payment.ts";
import { gatewayRefundKey } from "../refunds/gateway-refund-key.ts";

export interface RefundReconciliationWorkerOptions {
  database: Kysely<Database>;
  paymentGateways: PaymentGateways;
  logger?: FastifyBaseLogger;
  /** How old (in minutes) a pending refund must be before reconciliation queries the gateway. Default: 10 */
  staleAfterMinutes?: number;
  /**
   * Max stale refunds processed in one tick. Without this, a backlog of N
   * (gateway outage, traffic spike) makes a single tick's gateway-call count
   * scale with N. Default: 100 — see refund.repository.ts's listStaleRefunds.
   */
  batchSize?: number;
  /**
   * Max gateway calls in flight at once (see mapWithConcurrency). Only the
   * read-only gateway fetch is parallelized — the DB reconciliation writes
   * below stay strictly serial, since two stale refunds against the *same*
   * order racing their "total refunded so far" read-then-write would risk
   * the same cumulative-refund bug fixed elsewhere (see payment.worker.ts's
   * handleRefundSucceeded). Default: 5
   */
  concurrency?: number;
}

/** How long an unconfirmed refund reservation may wait for the gateway. */
const STRANDED_RESERVATION_HOURS = 24;

export function createRefundReconciliationWorker({
  database,
  paymentGateways,
  logger,
  staleAfterMinutes = 10,
  batchSize = 100,
  concurrency = 5,
}: RefundReconciliationWorkerOptions) {
  const courseAccessService = createCourseAccessService();
  const outbox = createOutboxService();

  /**
   * Looks for refunds whose answer was lost, at the gateways that can be
   * asked for one by its key (PayGlocal, which reports no refunds). One that
   * was made gets its gateway id here and is completed like any pending
   * refund below. Returns those that could not be asked about.
   */
  async function confirmLostRefunds(
    log: FastifyBaseLogger | undefined,
  ): Promise<string[]> {
    const providers = paymentGateways.all
      .filter((gateway) => gateway.findRefund)
      .map((gateway) => gateway.providerName);
    const notAsked: string[] = [];
    for (const refund of await refundRepo.listUnconfirmedRefunds(
      database,
      { providers, olderThanMinutes: staleAfterMinutes },
      batchSize,
    )) {
      try {
        const found =
          refund.gateway_payment_id &&
          (await paymentGateways.get(refund.gateway_provider)?.findRefund?.({
            gatewayPaymentId: refund.gateway_payment_id,
            idempotencyKey: gatewayRefundKey(refund),
          }));
        if (!found || found.status === "failed") continue;
        await refundRepo.finalizePendingRefund(database, refund.id, {
          gateway_refund_id: found.gatewayRefundId,
          status: "pending",
          updated_at: new Date(),
        });
        log?.warn(
          { refundId: refund.id, gatewayRefundId: found.gatewayRefundId },
          "Found a refund whose answer had been lost",
        );
      } catch (err) {
        notAsked.push(refund.id);
        log?.error(
          { err, refundId: refund.id },
          "Could not ask the gateway about an unconfirmed refund",
        );
      }
    }
    return notAsked;
  }

  /**
   * Polls the gateway for any refunds that have been pending for longer than
   * `staleAfterMinutes`. Updates the database status to match gateway truth.
   * Safe to call repeatedly — each update is conditional on current status.
   */
  async function reconcileStaleRefunds(): Promise<{
    resolved: number;
    skipped: number;
    errors: number;
  }> {
    const log = logger?.child({ job: "refund-reconciliation-worker" });
    await paymentGateways.ready?.();

    // Reservations with no gateway refund id cannot be reconciled below
    // (there is nothing to look up). After a day without a webhook claiming
    // them they are released so they stop blocking further refunds. Logged
    // at error level: someone should confirm in the gateway dashboard that
    // no refund was actually issued for them.
    const notAsked = await confirmLostRefunds(log);
    const stranded = await refundRepo.failStrandedReservations(
      database,
      STRANDED_RESERVATION_HOURS,
      undefined,
      notAsked,
    );
    for (const reservation of stranded) {
      log?.error(
        {
          refundId: reservation.id,
          orderId: reservation.order_id,
          amount: reservation.amount,
          currency: reservation.currency,
          reservedAt: reservation.created_at,
        },
        "Released a refund reservation that never received a gateway refund id; verify in the gateway dashboard that no refund was issued",
      );
    }

    const staleRefunds = await refundRepo.listStaleRefunds(
      database,
      staleAfterMinutes,
      batchSize,
    );

    let resolved = 0;
    let skipped = 0;
    let errors = 0;

    // 1. Fetch gateway status for every stale refund concurrently — this is
    //    the actual bottleneck (N sequential network round-trips), not the
    //    DB reconciliation below.
    const fetchResults = await mapWithConcurrency(
      staleRefunds,
      concurrency,
      async (refund) => {
        // Asked of the gateway the refunded payment was made through.
        const paymentGateway = paymentGateways.get(refund.gateway_provider);
        if (!refund.gateway_refund_id || !paymentGateway) {
          return {
            refund,
            gatewayRefund: null as GatewayRefundDetails | null,
            error: null as unknown,
          };
        }
        try {
          const gatewayRefund = await paymentGateway.fetchRefund(
            refund.gateway_refund_id,
          );
          return { refund, gatewayRefund, error: null as unknown };
        } catch (err) {
          return {
            refund,
            gatewayRefund: null as GatewayRefundDetails | null,
            error: err,
          };
        }
      },
    );

    // 2. Apply DB writes strictly serially, same as before parallelizing the
    //    fetch above — only the network calls were parallelized.
    for (const { refund, gatewayRefund, error } of fetchResults) {
      if (error) {
        log?.error(
          { err: error, refundId: refund.id },
          "Error fetching stale refund from gateway",
        );
        errors++;
        continue;
      }

      if (!refund.gateway_refund_id || !gatewayRefund) {
        skipped++;
        continue;
      }

      try {
        if (gatewayRefund.status === refund.status) {
          // Already in sync
          skipped++;
          continue;
        }

        if (gatewayRefund.status === "processed") {
          // A refund of an extra payment (payments/extra-payment.ts) is not
          // a refund of the order: its status and its access stay as they
          // are. It is completed the way its own answer or the gateway's
          // event would have completed it.
          const refundedPayment = await paymentRepo.findPaymentById(
            database,
            refund.payment_id,
          );
          if (refundedPayment?.error_code === SURPLUS_CAPTURE_ERROR_CODE) {
            await database.transaction().execute((trx) =>
              settleExtraPaymentRefund(trx, {
                paymentId: refundedPayment.id,
                gatewayRefundId: gatewayRefund.gatewayRefundId,
                amount: gatewayRefund.amount,
                currency: gatewayRefund.currency,
                now: new Date(),
              }),
            );
            log?.info(
              { refundId: refund.id, paymentId: refundedPayment.id },
              "Refund of an extra payment reconciled to processed; the order was not changed",
            );
            resolved++;
            continue;
          }

          const order = await orderRepo.findOrderById(
            database,
            refund.order_id,
          );
          if (!order) {
            skipped++;
            continue;
          }

          // Cumulative check via the shared helper (see refund.repository.ts's
          // sumOtherCountedRefunds) — previously reimplemented inline here
          // with a filter that only counted OTHER "processed" refunds, not
          // "pending" ones, unlike refund.service.ts / payment.worker.ts's
          // equivalent checks. That could under-count the true refunded
          // total whenever more than one refund for this order was in
          // flight at once. `refund` itself isn't "processed" yet at this
          // point (that update happens inside the transaction below), so
          // it's excluded by id and its amount added explicitly instead.
          const totalOtherRefundsAlready =
            await refundRepo.sumOtherCountedRefunds(database, refund.order_id, {
              refundId: refund.id,
            });
          const totalProcessed = totalOtherRefundsAlready + refund.amount;

          // Compare against the captured payment's amount; fall back to the
          // order total (also minor units) only if the payment row is missing.
          const payment = await paymentRepo.findPaymentById(
            database,
            refund.payment_id,
          );
          const orderTotalMinorUnits = payment?.amount ?? order.total_amount;

          await database.transaction().execute(async (trx) => {
            await refundRepo.updateRefundStatus(trx, refund.id, {
              status: "processed",
              updated_at: new Date(),
            });

            // Determine full vs partial based on the captured amount
            const isFullOrderRefund = totalProcessed >= orderTotalMinorUnits;
            await orderRepo.updateOrderStatus(trx, order.id, {
              status: isFullOrderRefund ? "refunded" : "partially_refunded",
              updated_at: new Date(),
            });

            if (refund.preserve_access) {
              // The admin who created this refund chose to keep the
              // learner's access — honor that on the async path too.
            } else if (isFullOrderRefund) {
              // Single shared owner of the access_grants + enrollments
              // revoke write — see course-access.service.ts.
              await courseAccessService.revokeAccessForOrder(trx, order);
            } else if (refund.order_item_id) {
              const targetItem = await orderRepo.findOrderItemById(
                trx,
                refund.order_item_id,
              );
              if (targetItem) {
                await courseAccessService.revokeAccessForOrderItem(trx, order, {
                  id: targetItem.id,
                  item_type: targetItem.item_type,
                  course_id: targetItem.course_id,
                  bundle_id: targetItem.bundle_id,
                  quiz_pricing_id: targetItem.quiz_pricing_id,
                });
              }
            }
            await outbox.publish(trx, {
              type: "refund.completed",
              version: 1,
              dedupeKey: `refund.completed:${refund.id}`,
              occurredAt: new Date(),
              payload: {
                refundId: refund.id,
                orderId: order.id,
                orderNumber: order.order_number,
                recipientUserId: order.user_id,
                amount: refund.amount,
                currency: refund.currency,
              },
            });
          });

          log?.info(
            { refundId: refund.id, orderId: order.id },
            "Stale refund reconciled to processed",
          );
          resolved++;
        } else if (gatewayRefund.status === "failed") {
          await database.transaction().execute(async (trx) => {
            const order = await orderRepo.findOrderByIdForUpdate(
              trx,
              refund.order_id,
            );
            await refundRepo.updateRefundStatus(trx, refund.id, {
              status: "failed",
              updated_at: new Date(),
            });
            if (!order) return;
            // The access this refund held comes back, unless another
            // refund still waiting at the gateway holds it too.
            await courseAccessService.releaseRefundHold(trx, order);
            const payment = await paymentRepo.findPaymentById(
              trx,
              refund.payment_id,
            );
            const waiting = (
              await refundRepo.listRefundsByOrderId(trx, order.id)
            ).filter(
              (other) =>
                other.status === "pending" &&
                other.gateway_refund_id &&
                !other.preserve_access,
            );
            if (waiting.length === 0 || !payment) return;
            const counted = await refundRepo.sumOtherCountedRefunds(
              trx,
              order.id,
            );
            if (counted >= payment.amount) {
              await courseAccessService.holdAccessForRefund(trx, order, null);
              return;
            }
            for (const other of waiting) {
              if (!other.order_item_id) continue;
              const item = await orderRepo.findOrderItemById(
                trx,
                other.order_item_id,
              );
              if (item) {
                await courseAccessService.holdAccessForRefund(trx, order, {
                  id: item.id,
                  item_type: item.item_type,
                  course_id: item.course_id,
                  bundle_id: item.bundle_id,
                  quiz_pricing_id: item.quiz_pricing_id,
                });
              }
            }
          });
          log?.warn(
            { refundId: refund.id },
            "Stale refund reconciled to failed",
          );
          resolved++;
        } else {
          // Still pending at gateway — skip
          skipped++;
        }
      } catch (err: unknown) {
        log?.error(
          { err, refundId: refund.id },
          "Error reconciling stale refund",
        );
        errors++;
      }
    }

    log?.info(
      { resolved, skipped, errors },
      "Refund reconciliation run complete",
    );
    return { resolved, skipped, errors };
  }

  return { reconcileStaleRefunds };
}
