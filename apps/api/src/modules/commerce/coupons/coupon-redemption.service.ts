import crypto from "node:crypto";
import type { Database } from "@veolms/database";
import type { Transaction } from "kysely";
import { createOutboxService } from "../../../events/outbox.service.ts";
import * as couponRepo from "./coupon.repository.ts";

/** Why the coupon of an order a gateway payment is for cannot be used. */
export type UnusableCouponReason =
  | "global_limit_reached"
  | "user_limit_reached"
  | "coupon_inactive"
  | "coupon_ended"
  | "coupon_missing";

/**
 * Records the coupon use of an order a gateway payment is about to pay,
 * inside the caller's transaction and before the order is marked paid.
 *
 * Unlike recordCouponRedemptionForPaidOrder below, a coupon that can no
 * longer be used does not let the order through: the reason is returned,
 * and the caller keeps the money as an extra payment that goes back to the
 * buyer, granting nothing (payment-reconciliation.service.ts). Without
 * this, a gateway order kept from an old checkout could be paid at the
 * coupon's terms after the order had stopped holding its place in the
 * coupon's limits, as many times as there were such orders.
 *
 * The coupon cannot be used when its limits are reached (counted under its
 * row lock), when staff turned it off, or when it ended longer than
 * `graceMs` before the money was taken (`capturedAt`). The grace is the one
 * a late payment of an order gets, so a buyer who opened the payment window
 * just before a sale ended can still finish paying.
 */
export async function redeemCouponForGatewayPayment(
  transaction: Transaction<Database>,
  input: {
    order: {
      id: string;
      user_id: string;
      coupon_id: string | null;
      discount_amount: number;
    };
    capturedAt: Date;
    graceMs: number;
    now: Date;
  },
): Promise<{ ok: true } | { ok: false; reason: UnusableCouponReason }> {
  const { order, capturedAt, graceMs, now } = input;
  if (!order.coupon_id) return { ok: true };

  const coupon = await couponRepo.findCouponByIdForUpdate(
    transaction,
    order.coupon_id,
  );
  if (!coupon) return { ok: false, reason: "coupon_missing" };
  if (!coupon.is_active) return { ok: false, reason: "coupon_inactive" };
  if (new Date(coupon.expires_at).getTime() + graceMs < capturedAt.getTime()) {
    return { ok: false, reason: "coupon_ended" };
  }

  const redemptionResult =
    await couponRepo.insertCouponRedemptionIfLimitNotReached(transaction, {
      id: crypto.randomUUID(),
      coupon_id: order.coupon_id,
      user_id: order.user_id,
      order_id: order.id,
      discount_amount: order.discount_amount,
      global_usage_limit: coupon.global_usage_limit ?? null,
      per_user_limit: coupon.per_user_limit ?? null,
      created_at: now,
    });
  return redemptionResult.success
    ? { ok: true }
    : { ok: false, reason: redemptionResult.reason };
}

/**
 * Records the coupon use of an order that has just been paid, inside the
 * caller's transaction. Orders paid without the gateway come through here
 * (manual verification; a gateway payment goes through
 * redeemCouponForGatewayPayment above, and a no-cost one through here), so
 * a coupon's limits count them all: an order paid by hand used to leave no
 * redemption, and the coupon could be used again.
 *
 * The buyer has already paid by the time this runs, so reaching a limit
 * here does not undo the order. The redemption is skipped and an event is
 * published for whoever looks after coupons. The limits themselves are
 * enforced earlier, when the order is created.
 */
export async function recordCouponRedemptionForPaidOrder(
  transaction: Transaction<Database>,
  input: {
    order: {
      id: string;
      user_id: string;
      coupon_id: string | null;
      discount_amount: number;
    };
    paymentId: string;
    now: Date;
  },
): Promise<void> {
  const { order, paymentId, now } = input;
  if (!order.coupon_id) return;

  const coupon = await couponRepo.findCouponById(transaction, order.coupon_id);

  const redemptionResult =
    await couponRepo.insertCouponRedemptionIfLimitNotReached(transaction, {
      id: crypto.randomUUID(),
      coupon_id: order.coupon_id,
      user_id: order.user_id,
      order_id: order.id,
      discount_amount: order.discount_amount,
      global_usage_limit: coupon?.global_usage_limit ?? null,
      per_user_limit: coupon?.per_user_limit ?? null,
      created_at: now,
    });

  if (redemptionResult.success) return;

  await createOutboxService().publish(transaction, {
    type: "coupon.redemption_limit_exceeded_at_finalization",
    version: 1,
    dedupeKey: `coupon.redemption_limit_exceeded:${paymentId}`,
    occurredAt: now,
    payload: {
      paymentId,
      orderId: order.id,
      couponId: order.coupon_id,
      couponCode: coupon?.code ?? order.coupon_id,
      reason: redemptionResult.reason,
    },
  });
}
