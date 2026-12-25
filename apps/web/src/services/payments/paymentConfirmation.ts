/**
 * What a buyer is told between the gateway taking a payment and this app
 * recording it.
 *
 * The browser's own confirmation call (`/payments/verify`) is only one of
 * three ways an order gets fulfilled; the gateway's webhook and the
 * server's recovery cycle are the others. So when that call fails after the
 * buyer has paid, the money has usually been taken and the order is about
 * to be marked paid anyway. The page waits for that (see
 * `useAwaitPaidOrder`) and says so. It never says the payment failed, and
 * it never suggests paying again.
 *
 * Kept here, free of React, so every checkout says the same thing.
 */

/** What was bought, as the sentence names it. */
export type ConfirmedPurchase = "course" | "quiz" | "workshop";

/** Shown while the page waits for the order to be marked paid. */
export const PAYMENT_BEING_CONFIRMED_MESSAGE =
  "Payment received. We are confirming your access — this can take a few minutes. Please do not pay again.";

/**
 * Whether the server took the payment without it buying anything: the
 * order had expired by the time the money arrived (or could no longer be
 * sold as it was), so the payment is being refunded in full. The browser's
 * confirmation then answers with the order's status, not "paid".
 */
export function paymentWasRefunded(result: { orderStatus: string }): boolean {
  return result.orderStatus !== "paid";
}

/** Shown when the payment arrived for an order that had already expired. */
export const PAYMENT_REFUNDED_ORDER_EXPIRED_MESSAGE =
  "This order had expired before your payment reached us, so nothing was bought. Your payment is being refunded in full. You can buy again whenever you are ready.";

/** Shown when the window closed and a payment for it may still arrive. */
export function unansweredCloseMessage(purchase: ConfirmedPurchase): string {
  return `The payment window closed before we heard back from it. If your payment went through, your ${purchase} will unlock by itself within a few minutes, so please check Purchase History before paying again.`;
}

/** Shown when the wait ran out before the order was marked paid. */
export function paymentConfirmationDelayedMessage(
  purchase: ConfirmedPurchase,
): string {
  return `Your payment was received, but confirming it is taking longer than usual. Your ${purchase} will unlock automatically — check Purchase History in a few minutes. Please do not pay again.`;
}
