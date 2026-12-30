import type { Json } from "@veolms/database";
import { sql } from "kysely";

import type { Executor } from "../shared/repository.types.ts";

/**
 * The fields of a payment company's message that say nothing about a person.
 * A list of what stays, so a field we have never seen is removed. The gateways
 * must still read from it what was paid or returned: a dead event can be
 * queued again.
 */
const PAYMENT_FIELDS = new Set(
  `id entity event event_type type status method provider amount amount_paid
  amount_due amount_refunded base_amount base_currency currency fee tax
  captured international refund_status order_id orderId payment_id paymentId
  refund_id refundId invoice_id gatewayOrderId gatewayPaymentId gatewayRefundId
  gateway_order_id gateway_payment_id error_code error_reason error_source
  error_step created_at createdAt occurred_at paid_at attempts receipt
  refunded_by account_id contains payload payment order refund speed_processed
  speed_requested settlement_id amountMinor eventId

  data timestamp checkout_session_id total_amount is_partial refunds metadata
  veolms_amount veolms_currency

  event_time cf_payment_id payment_status payment_amount payment_currency
  payment_group refund_amount refund_currency`.split(/\s+/u),
);

export function withoutPerson(value: unknown): Json {
  if (Array.isArray(value)) return value.map(withoutPerson);
  if (value === null || typeof value !== "object") return value as Json;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => PAYMENT_FIELDS.has(key))
      .map(([key, item]) => [key, withoutPerson(item)]),
  ) as Json;
}

/** Every short text in a message: the payment company's numbers are among them. */
function textsIn(value: unknown): string[] {
  if (typeof value === "string") return value.length <= 100 ? [value] : [];
  if (value === null || typeof value !== "object") return [];
  return Object.values(value).flatMap(textsIn);
}

/** How they paid ("upi") stays; their UPI address or card does not. */
export const methodWithoutPerson = sql`case
  when jsonb_typeof(payment_method) = 'object' and payment_method ? 'method'
    then jsonb_build_object('method', payment_method -> 'method')
  when jsonb_typeof(payment_method) = 'string' then payment_method
  else null end`;

/**
 * A message about a payment whose buyer was deleted for good (a refund made
 * later, say) names the buyer again. Once it is worked off, what names them
 * is removed. The buyer then is the nameless account of the deletion.
 */
export async function forgetDeletedBuyer(
  database: Executor,
  event: { id: string; payload: unknown },
): Promise<void> {
  const numbers = [...new Set(textsIn(event.payload))];
  const paid = await sql<{ id: string }>`
    select p.id from payments p
    join orders o on o.id = p.order_id
    join users u on u.id = o.user_id
    where (p.gateway_order_id = any(${numbers}::text[])
        or p.gateway_payment_id = any(${numbers}::text[]))
      and u.is_deleted and u.email is null and u.phone_no is null
      and u.username like 'deleted\\_%'
  `.execute(database);
  if (paid.rows.length === 0) return;
  await sql`
    update webhook_events
    set payload = ${JSON.stringify(withoutPerson(event.payload))}::jsonb
    where id = ${event.id}
  `.execute(database);
  await sql`
    update payments set payment_method = ${methodWithoutPerson}
    where id = any(${paid.rows.map((row) => row.id)}::uuid[])
      and payment_method is not null
  `.execute(database);
}
