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

    // Reservations with no gateway refund id cannot be reconciled below
    // (there is nothing to look up). After a day without a webhook claiming
    // them they are released so they stop blocking further refunds. Logged
    // at error level: someone should confirm in the gateway dashboard that
    // no refund was actually issued for them.
    const stranded = await refundRepo.failStrandedReservations(
      database,
      STRANDED_RESERVATION_HOURS,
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

    // Sooner than that, the gateway can settle it: a reservation whose
    // payment, as the gateway reports it, has no refund at all was never
    // made there (the earlier attempt was refused or never arrived), so it
    // is released and the order can be refunded again. Anything else (the
    // gateway reports some refund, or does not say, or cannot be asked)
    // waits for the 24-hour release above.
    const unconfirmed = await refundRepo.listUnconfirmedReservations(
      database,
      staleAfterMinutes,
      batchSize,
    );
    await mapWithConcurrency(unconfirmed, concurrency, async (reservation) => {
      const paymentGateway = paymentGateways.get(reservation.gateway_provider);
      if (!paymentGateway || !reservation.gateway_payment_id) return;
      try {
        const payment = await paymentGateway.getPayment(
          reservation.gateway_payment_id,
        );
        if (payment.amountRefunded !== 0 || payment.status === "refunded") {
          return;
        }
        if (
          await refundRepo.releaseUnconfirmedReservation(
            database,
            reservation.id,
          )
        ) {
          log?.warn(
            {
              refundId: reservation.id,
              orderId: reservation.order_id,
              amount: reservation.amount,
              currency: reservation.currency,
            },
            "Released a refund reservation the gateway never made (the payment has no refund there)",
          );
        }
      } catch (err) {
        log?.error(
          { err, refundId: reservation.id },
          "Could not ask the gateway about an unconfirmed refund reservation",
        );
      }
    });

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

          const settled = await database.transaction().execute(async (trx) => {
            // The gateway's event, or another worker, may have settled it.
            await orderRepo.findOrderByIdForUpdate(trx, order.id);
            if (
              !(await refundRepo.settleWaitingRefund(
                trx,
                refund.id,
                "processed",
              ))
            ) {
              return false;
            }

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
                  workshop_id: targetItem.workshop_id,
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
            return true;
          });
          if (!settled) {
            skipped++;
            continue;
          }

          log?.info(
            { refundId: refund.id, orderId: order.id },
            "Stale refund reconciled to processed",
          );
          resolved++;
        } else if (gatewayRefund.status === "failed") {
          const released = await database.transaction().execute(async (trx) => {
            const order = await orderRepo.findOrderByIdForUpdate(
              trx,
              refund.order_id,
            );
            if (
              !(await refundRepo.settleWaitingRefund(trx, refund.id, "failed"))
            ) {
              return null;
            }
            if (!order) return { orderId: refund.order_id, withoutCopy: [] };
            // The access this refund held comes back, unless another
            // refund still waiting at the gateway holds it too.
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
            const waitingItems = [];
            if (waiting.length > 0 && payment) {
              const counted = await refundRepo.sumOtherCountedRefunds(
                trx,
                order.id,
              );
              // Together they still take back the whole order.
              if (counted >= payment.amount) {
                return { orderId: order.id, withoutCopy: [] };
              }
              for (const other of waiting) {
                if (!other.order_item_id) continue;
                const item = await orderRepo.findOrderItemById(
                  trx,
                  other.order_item_id,
                );
                if (item) waitingItems.push(item);
              }
            }
            return {
              orderId: order.id,
              withoutCopy: await courseAccessService.releaseRefundHold(
                trx,
                order,
                waitingItems,
              ),
            };
          });
          if (!released) {
            skipped++;
            continue;
          }
          if (released.withoutCopy.length > 0) {
            log?.warn(
              {
                refundId: refund.id,
                orderId: released.orderId,
                courseIds: released.withoutCopy,
              },
              "A refund failed and no copy was kept of the access it held; check that the learner has what they paid for",
            );
          }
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
