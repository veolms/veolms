import type { DatabaseExecutor as Executor } from "@veolms/database";
import { exchangeRates } from "../pricing/automatic-international-price.ts";
import { recordOrderSettlement } from "../orders/order.repository.ts";

/**
 * What a payment in dollars counts as in the rupee reports. Razorpay says
 * what it settles such a payment for; PayGlocal does not, so its payments
 * count at the day's rate, the one automatic prices use (an estimate: what
 * reaches the bank differs by PayGlocal's own rate and fee).
 */
const GATEWAYS_WITHOUT_SETTLEMENT: ReadonlySet<string> = new Set(["payglocal"]);

/** 4399 cents at 88.5 rupees a dollar, in paise (both have 100 to one). */
export function estimatedSettlement(amount: number, inrPerUsd: number): number {
  return Math.round(amount * inrPerUsd);
}

/**
 * Records it on the payment's order, once. Best effort: the payment is
 * settled whether or not a rate is to be had, and an order without one is
 * counted in dollars, on its own.
 */
export async function recordSettlement(
  database: Executor,
  payment: {
    order_id: string;
    gateway_provider: string;
    amount: number;
    currency: string;
  },
): Promise<void> {
  if (
    !GATEWAYS_WITHOUT_SETTLEMENT.has(payment.gateway_provider) ||
    payment.currency !== "USD"
  ) {
    return;
  }
  try {
    const rate = await exchangeRates.inrPerUsd();
    if (!rate) return;
    await recordOrderSettlement(database, payment.order_id, {
      amount: estimatedSettlement(payment.amount, rate),
      currency: "INR",
    });
  } catch {
    // See above.
  }
}
