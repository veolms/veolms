import type { PaymentGateways } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";
import { reportDuplicatePurchases } from "./duplicate-purchase.ts";
import { findGatewayCapture } from "./captured-gateway-payment.ts";
import type { ExtraPaymentRefundService } from "./extra-payment-refund.service.ts";
import type { PaymentReconciliationService } from "./payment-reconciliation.service.ts";
import type * as paymentRepo from "./payment.repository.ts";
import { recordSettlement } from "./settlement.ts";

type PaymentRow = NonNullable<
  Awaited<ReturnType<typeof paymentRepo.findPaymentById>>
>;

/**
 * - `recovered`: the money was taken, and the order is now delivered.
 * - `extra`: the money was taken and bought nothing (the order was already
 *   paid, had expired, …): it goes back, or is listed for staff.
 * - `already-final`: another path had settled the payment.
 * - `open`: nothing was captured (yet).
 */
export type GatewayPaymentCheckOutcome =
  "recovered" | "extra" | "already-final" | "open";

/**
 * Asks the gateway about one of our payments and settles it by what the
 * gateway answers: the recovery cycle, a gateway whose notices are not
 * signed, and the buyer coming back from a gateway's own page all do exactly
 * this. Only the gateway's answer counts, with the amount and currency the
 * order has; what led to the question decides nothing.
 */
export function createGatewayPaymentCheck({
  database,
  paymentGateways,
  reconciliation,
  extraPaymentRefunds,
  log,
}: {
  database: Kysely<Database>;
  paymentGateways: PaymentGateways;
  reconciliation: PaymentReconciliationService;
  extraPaymentRefunds: ExtraPaymentRefundService;
  log?: FastifyBaseLogger;
}) {
  return async function checkGatewayPayment(
    payment: PaymentRow,
  ): Promise<GatewayPaymentCheckOutcome> {
    const paymentGateway = paymentGateways.get(payment.gateway_provider);
    if (!paymentGateway) {
      throw new Error(
        `Payment gateway "${payment.gateway_provider}" is not set up`,
      );
    }
    const capture = await findGatewayCapture(paymentGateway, payment);
    if (capture.state === "unpaid") return "open";

    if (capture.state === "paid-unidentified") {
      log?.warn(
        {
          paymentId: payment.id,
          gatewayOrderId: payment.gateway_order_id,
        },
        "Gateway order is paid but no captured payment found via API; deferring to webhook",
      );
      return "open";
    }

    const gatewayPaymentId = capture.gatewayPaymentId;
    const result = await reconciliation.finalizeSuccessfulPayment({
      paymentId: payment.id,
      gatewayPaymentId,
      paymentMethod: capture.paymentMethod,
      ...(capture.state === "mismatch"
        ? { paidInstead: capture.paidInstead }
        : {}),
    });

    if (
      result.outcome === "finalized" ||
      result.outcome === "already_captured"
    ) {
      await recordSettlement(database, payment);
    }

    if (result.outcome === "finalized") {
      log?.info(
        { paymentId: payment.id, orderId: result.orderId },
        "Payment recovered and fulfilled via gateway order verification",
      );
      if (result.orderId && result.userId) {
        // See duplicate-purchase.ts: a recovered payment is often the one
        // for an order the buyer had already replaced and paid again.
        await reportDuplicatePurchases({
          database,
          log,
          order: { id: result.orderId, userId: result.userId },
          payment: {
            id: payment.id,
            gatewayPaymentId,
            amount: payment.amount,
            currency: payment.currency,
          },
        });
      }
      return "recovered";
    }
    if (result.autoRefundReserved) {
      // The money was captured for an order that is already paid, or for
      // something the buyer already has. It goes back to them.
      log?.warn(
        { paymentId: payment.id, orderId: result.orderId },
        "Recovered payment is an extra payment; nothing granted, and it is being refunded automatically",
      );
      await extraPaymentRefunds.refundExtraPayment(payment.id);
      return "extra";
    }
    if (
      result.outcome === "recorded_as_surplus" ||
      result.outcome === "recorded_as_extra"
    ) {
      // Logged as an error on purpose: someone has to return this money.
      log?.error(
        { paymentId: payment.id, orderId: result.orderId },
        "Recovered payment is an extra payment that is not refunded automatically; nothing granted. Refund it from the gateway dashboard",
      );
      return "extra";
    }
    log?.info(
      { paymentId: payment.id },
      "Payment already finalized by another path",
    );
    return "already-final";
  };
}
