import crypto from "node:crypto";
import { isAutoRefundKey } from "../payments/extra-payment.ts";

/**
 * The key a refund is asked for under at its gateway. The same refund always
 * has the same key, so asking again is asking for the same refund, and one
 * whose answer was lost can be looked for by it. A caller's key is hashed to
 * stay within any header length limit; an automatic refund, and one asked for
 * without a key, goes by its own id.
 */
export function gatewayRefundKey(refund: {
  id: string;
  order_id: string;
  idempotency_key: string | null;
}): string {
  if (!refund.idempotency_key || isAutoRefundKey(refund.idempotency_key)) {
    return refund.id;
  }
  return crypto
    .createHash("sha256")
    .update(`refund:${refund.order_id}:${refund.idempotency_key}`)
    .digest("hex");
}
