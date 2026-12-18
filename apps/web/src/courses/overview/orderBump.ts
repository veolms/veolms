import type {
  CartItemInput,
  CheckoutPreviewResponse,
} from "@veolms/contracts/commerce/order";
import { getApiError } from "../../lib/api-error.ts";

/** One line of a checkout preview, after discounts. */
export type PreviewLine = NonNullable<CheckoutPreviewResponse["lines"]>[number];

/** A row of the totals under the add-on. */
export interface BumpTotalRow {
  label: string;
  amount: number;
}

/**
 * What the idempotency key stands for: the item, the add-on version ticked
 * (null when none) and the coupon. A repeat with another add-on choice is a
 * different purchase, so it must not replay the earlier order.
 */
export function checkoutIntent(
  item: CartItemInput,
  bumpVersionId: string | null,
  couponCode: string | null,
): string {
  return JSON.stringify([item, bumpVersionId, couponCode]);
}

/** The item with the add-on when it is ticked and offered; without it otherwise. */
export function withBump(
  item: CartItemInput,
  selected: boolean,
  offered: { versionId: string } | null,
): CartItemInput {
  const rest = { ...item };
  delete rest.bump;
  return selected && offered
    ? { ...rest, bump: { offerVersionId: offered.versionId } }
    : rest;
}

/**
 * The rows under a ticked add-on: the course (or bundle), the add-on and
 * their total. Empty when the preview has no add-on line.
 */
export function bumpTotals(
  lines: readonly PreviewLine[],
  parentLabel: "Course" | "Bundle",
): BumpTotalRow[] {
  if (!lines.some((line) => line.role === "bump")) return [];
  const rows = lines.map((line) => ({
    label: line.role === "bump" ? "Add-on" : parentLabel,
    amount: line.amount,
  }));
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  return [...rows, { label: "Total", amount: total }];
}

/**
 * The server refused the add-on the page showed: its version changed, or
 * it is no longer offered. Anything else (`CHECKOUT_IN_PROGRESS` included)
 * keeps its own handling.
 */
export function isBumpRefusal(
  error: unknown,
): "changed" | "unavailable" | null {
  if (!error || typeof error !== "object") return null;
  const { code } = getApiError(error);
  return code === "BUMP_OFFER_CHANGED"
    ? "changed"
    : code === "BUMP_UNAVAILABLE"
      ? "unavailable"
      : null;
}

/**
 * A preview read for the course (or bundle) alone: the add-on's line taken
 * out of the totals. The coupon's figures on the card describe the course;
 * the add-on has its own rows (coupons never apply to it).
 */
export function primaryOnlyPreview<
  T extends {
    pricing: { subtotalAmount?: number | undefined; totalAmount: number };
    lines?: readonly PreviewLine[] | undefined;
  },
>(res: T): T {
  const bumpAmount = (res.lines ?? [])
    .filter((line) => line.role === "bump")
    .reduce((sum, line) => sum + line.amount, 0);
  if (bumpAmount === 0) return res;
  return {
    ...res,
    pricing: {
      ...res.pricing,
      totalAmount: Math.max(0, res.pricing.totalAmount - bumpAmount),
      ...(res.pricing.subtotalAmount !== undefined
        ? {
            subtotalAmount: Math.max(
              0,
              res.pricing.subtotalAmount - bumpAmount,
            ),
          }
        : {}),
    },
  };
}
