/**
 * The order bump at checkout: which add-on goes with a request, the totals
 * with it, and the extra columns its order line and order carry. Shared by
 * the preview and order creation so both price a request the same way.
 */
import type {
  CartItemInput,
  CheckoutPreviewResponse,
  PaymentGateway,
  PaymentGateways,
  PricingCalculation,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import { CommerceErrors } from "../shared/commerce.errors.ts";
import type { Executor } from "../shared/repository.types.ts";
import {
  resolveBumpOffer,
  type ResolveBumpInput,
  type ResolvedBump,
} from "./order-bump-resolver.ts";

/**
 * The gateway a new payment from `country` would use, or undefined when the
 * academy has none set up. Only the add-on needs it (it is never offered
 * without a gateway that can refund part of an order), so a checkout that
 * needs no gateway, such as a free course, must not fail for its absence.
 * Any other error is not swallowed.
 */
export function gatewayForBump(
  gateways: PaymentGateways,
  country: string | null | undefined,
): PaymentGateway | undefined {
  try {
    return gateways.forCountry(country);
  } catch (error) {
    if (error instanceof AppError && error.code === "PAYMENTS_NOT_CONFIGURED") {
      return undefined;
    }
    throw error;
  }
}

/**
 * The pricing with the add-on as its last line. The add-on is added after
 * the coupon was allocated, so no discount ever reaches it (D3).
 */
export function withBump(
  pricing: PricingCalculation,
  bump: ResolvedBump,
): PricingCalculation {
  return {
    ...pricing,
    subtotalAmount: pricing.subtotalAmount + bump.price,
    totalAmount: pricing.totalAmount + bump.price,
    items: [
      ...pricing.items,
      {
        itemType: bump.bumpType,
        itemId: bump.bumpId,
        title: bump.headline,
        unitPrice: bump.price,
        discountAmount: 0,
        taxAmount: 0,
        finalAmount: bump.price,
        lineRole: "bump",
        bumpOfferVersionId: bump.versionId,
      },
    ],
  };
}

/** Refuses an add-on on a checkout of more than one item. */
export function assertBumpOnSingleItem(
  items: ReadonlyArray<Pick<CartItemInput, "bump">>,
): void {
  if (items.length !== 1 && items.some((item) => item.bump)) {
    throw CommerceErrors.BUMP_SINGLE_ITEM_ONLY();
  }
}

export interface AppliedBump {
  /** The pricing to charge: with the add-on line when it was ticked. */
  pricing: PricingCalculation;
  /** What this checkout offers, ticked or not. */
  offered: ResolvedBump | null;
  selected: boolean;
}

export interface ApplyRequestedBumpInput {
  request: { items: CartItemInput[] };
  userId?: string;
  /** Pricing of the request alone; its first line is the parent. */
  pricing: PricingCalculation;
  /** The gateway a new payment of this buyer would be opened with. */
  gateway: PaymentGateway | undefined;
  now: Date;
  storage?: ResolveBumpInput["storage"];
}

/**
 * Resolves the add-on for the request's one course or bundle and, when the
 * request ticked it, adds it to the pricing. A ticked add-on that is no
 * longer on offer, or whose version is not the one shown, is refused: the
 * price never changes without the buyer seeing it.
 *
 * Read-only: it locks nothing (see resolveBumpOffer).
 */
export async function applyRequestedBump(
  executor: Executor,
  input: ApplyRequestedBumpInput,
): Promise<AppliedBump> {
  const { items } = input.request;
  assertBumpOnSingleItem(items);
  const [item] = items;
  const requested = item?.bump;

  const parent =
    items.length === 1 && item?.itemType === "course" && item.courseId
      ? { type: "course" as const, id: item.courseId }
      : items.length === 1 && item?.itemType === "bundle" && item.bundleId
        ? { type: "bundle" as const, id: item.bundleId }
        : null;
  const offered = parent
    ? await resolveBumpOffer(executor, {
        parent,
        userId: input.userId,
        pricing: input.pricing,
        gateway: input.gateway,
        now: input.now,
        storage: input.storage,
      })
    : null;

  if (!requested) {
    return { pricing: input.pricing, offered, selected: false };
  }
  if (!offered) throw CommerceErrors.BUMP_UNAVAILABLE();
  if (requested.offerVersionId !== offered.versionId) {
    throw CommerceErrors.BUMP_OFFER_CHANGED();
  }
  return {
    pricing: withBump(input.pricing, offered),
    offered,
    selected: true,
  };
}

/** The preview's `bump` and `lines`, in the pricing's amount unit. */
export function previewBumpFields(
  applied: AppliedBump,
): Pick<CheckoutPreviewResponse, "bump" | "lines"> {
  const { offered } = applied;
  return {
    bump: offered
      ? {
          offered: {
            versionId: offered.versionId,
            headline: offered.headline,
            description: offered.description,
            imageUrl: offered.imageUrl,
            price: offered.price,
            currency: offered.currency,
            amountUnit: offered.amountUnit,
          },
          selected: applied.selected,
        }
      : null,
    lines: applied.pricing.items.map((line) => ({
      role: line.lineRole ?? "primary",
      title: line.title,
      amount: line.finalAmount,
    })),
  };
}

/**
 * The version to record as offered on a new order: the one on offer, when
 * the buyer ticked it or the preview they saw showed that same version.
 */
export function offeredBumpVersionId(
  applied: AppliedBump,
  shownVersionId: string | undefined,
): string | null {
  if (!applied.offered) return null;
  return applied.selected || shownVersionId === applied.offered.versionId
    ? applied.offered.versionId
    : null;
}

/**
 * The order line columns that tie an add-on line to the order's primary
 * line (`primaryRowId`, the id of the order's first line). Empty for any
 * other line.
 */
export function bumpLineColumns(
  line: PricingCalculation["items"][number],
  primaryRowId: string,
):
  | {
      line_role: "bump";
      parent_item_id: string;
      bump_offer_version_id: string;
    }
  | Record<string, never> {
  if (line.lineRole !== "bump") return {};
  if (!line.bumpOfferVersionId) {
    throw new Error("An add-on line has no offer version.");
  }
  return {
    line_role: "bump",
    parent_item_id: primaryRowId,
    bump_offer_version_id: line.bumpOfferVersionId,
  };
}
