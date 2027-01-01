import type { GatewayPaymentEarnings } from "@veolms/contracts";

/** The currency sales in other currencies are counted in. */
export const SETTLEMENT_CURRENCY = "INR";

export interface OrderSettlement {
  amount: number;
  currency: string;
  /** Worked out at the day's rate: the gateway has not paid it out yet. */
  estimated: boolean;
}

/**
 * What a payment settles for in rupees: what the gateway paid out for it
 * when it has, otherwise what it earned at the day's rate, marked as an
 * estimate. Null when neither can be said. Amounts are minor units, and
 * every currency here has two decimals.
 *
 * `perUsd` is how much of each currency one dollar buys.
 */
export function settlementFromEarnings(
  earnings: GatewayPaymentEarnings,
  perUsd: Readonly<Record<string, number>>,
): OrderSettlement | null {
  const { net, paidOut, feesKnown } = earnings;
  const exact = [paidOut, net].find(
    (money) => money?.currency === SETTLEMENT_CURRENCY,
  );
  if (exact) {
    return {
      amount: exact.amount,
      currency: SETTLEMENT_CURRENCY,
      estimated: !feesKnown,
    };
  }
  const from = net.currency === "USD" ? 1 : perUsd[net.currency];
  const to = perUsd[SETTLEMENT_CURRENCY];
  if (!from || !to) return null;
  return {
    amount: Math.round((net.amount / from) * to),
    currency: SETTLEMENT_CURRENCY,
    estimated: true,
  };
}
