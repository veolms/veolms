import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import type { FastifyBaseLogger } from "fastify";
import type { PaymentGateways } from "@veolms/contracts";
import {
  exchangeRates as sharedExchangeRates,
  type ExchangeRates,
} from "../pricing/automatic-international-price.ts";
import * as orderRepo from "../orders/order.repository.ts";
import {
  SETTLEMENT_CURRENCY,
  settlementFromEarnings,
} from "../payments/payment-settlement.ts";

export interface SettlementWorkerOptions {
  database: Kysely<Database>;
  paymentGateways: PaymentGateways;
  exchangeRates?: ExchangeRates;
  logger?: FastifyBaseLogger;
  /** Most orders asked about in one tick. Default: 20 */
  batchSize?: number;
}

/**
 * Finds out what sales in another currency earned in rupees, from a gateway
 * that says so only after the payment (Dodo Payments: its fee is posted
 * afterwards, and the rupees are known when it pays out). An order without
 * a figure is asked about soon, one with an estimate twice a day until the
 * payout settles it. Older sales are filled in the same way.
 */
export function createSettlementWorker({
  database,
  paymentGateways,
  exchangeRates = sharedExchangeRates,
  logger,
  batchSize = 20,
}: SettlementWorkerOptions) {
  const providers = paymentGateways.all
    .filter((gateway) => gateway.fetchEarnings)
    .map((gateway) => gateway.providerName);

  async function recordSettlements(): Promise<{
    recorded: number;
    errors: number;
  }> {
    if (providers.length === 0) return { recorded: 0, errors: 0 };
    const log = logger?.child({ job: "settlement-worker" });
    const due = await orderRepo.listOrdersToSettle(database, {
      providers,
      currency: SETTLEMENT_CURRENCY,
      now: new Date(),
      limit: batchSize,
    });

    let recorded = 0;
    let errors = 0;
    // One at a time: each is a few calls, and nobody waits for them.
    for (const order of due) {
      try {
        const earnings = await paymentGateways
          .get(order.gateway_provider)
          ?.fetchEarnings?.(order.gateway_payment_id);
        const settlement = earnings
          ? settlementFromEarnings(earnings, await exchangeRates.perUsd())
          : null;
        await orderRepo.recordCheckedSettlement(
          database,
          order.id,
          settlement,
          new Date(),
        );
        if (settlement) recorded++;
      } catch (error) {
        errors++;
        log?.warn(
          { err: error, orderId: order.id },
          "Could not find out what an order settles for; it is asked about again later",
        );
        // Noted as asked, so one failing order does not hold up the rest.
        await orderRepo.recordCheckedSettlement(
          database,
          order.id,
          null,
          new Date(),
        );
      }
    }
    if (recorded > 0) log?.info({ recorded }, "Recorded order settlements");
    return { recorded, errors };
  }

  return { recordSettlements };
}
