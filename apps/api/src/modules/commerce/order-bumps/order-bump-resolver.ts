import { createCache } from "@veolms/api-core";
import type {
  OrderBumpParentType,
  PaymentGateway,
  PricingCalculation,
} from "@veolms/contracts";
import { isFeatureOn } from "../../authorization/permission-cache.ts";
import * as enrollmentRepo from "../enrollments/enrollment.repository.ts";
import { minimumCardPayment, minorUnitsPerMajor } from "../shared/currency.ts";
import type { Executor } from "../shared/repository.types.ts";
import { bumpIdOf, loadParent, loadProduct } from "./order-bump-views.ts";
import * as repo from "./order-bump.repository.ts";

/** An offer a buyer can take, priced in the pricing calculation's unit. */
export interface ResolvedBump {
  offerId: string;
  versionId: string;
  bumpType: "course" | "bundle";
  bumpId: string;
  headline: string;
  description: string;
  imageUrl: string | null;
  price: number;
  currency: string;
  amountUnit: "major" | "minor";
}

/** The published offer of one parent, as cached (plain JSON, dates as ISO). */
interface CachedOffer {
  offerId: string;
  status: string;
  versionId: string;
  bumpType: "course" | "bundle";
  bumpId: string;
  headline: string;
  description: string;
  imageStorageKey: string | null;
  priceAmount: number;
  currency: string;
  intlPriceAmount: number | null;
  intlCurrency: string | null;
  startsAt: string | null;
  endsAt: string | null;
}

export interface BumpFacts {
  offer: CachedOffer;
  now: Date;
  /** The primary line's unit price, in the pricing calculation's unit. */
  primaryUnitPrice: number;
  pricingTotal: number;
  pricingCurrency: string;
  amountUnit: "major" | "minor";
  /** The bump product is for sale. */
  onSale: boolean;
  /** The buyer already has a course the bump would give. */
  owned: boolean;
  partialRefunds: boolean;
  imageUrl: string | null;
}

/** The checks that need no I/O, in the order the brief lists them. */
export function bumpEligibility(facts: BumpFacts): ResolvedBump | null {
  const { offer, now } = facts;
  if (offer.status !== "published") return null;
  if (offer.startsAt && now < new Date(offer.startsAt)) return null;
  if (offer.endsAt && now >= new Date(offer.endsAt)) return null;
  if (!(facts.primaryUnitPrice > 0)) return null;
  if (!facts.onSale || facts.owned) return null;

  let price: number;
  if (facts.amountUnit === "major") {
    if (offer.currency !== facts.pricingCurrency) return null;
    price = offer.priceAmount / minorUnitsPerMajor(offer.currency);
  } else {
    if (
      offer.intlPriceAmount === null ||
      offer.intlCurrency !== facts.pricingCurrency
    ) {
      return null;
    }
    price = offer.intlPriceAmount;
  }
  if (!Number.isInteger(price) || price <= 0) return null;

  if (!facts.partialRefunds) return null;

  const perMajor =
    facts.amountUnit === "major"
      ? minorUnitsPerMajor(facts.pricingCurrency)
      : 1;
  if (
    (facts.pricingTotal + price) * perMajor <
    minimumCardPayment(facts.pricingCurrency)
  ) {
    return null;
  }

  return {
    offerId: offer.offerId,
    versionId: offer.versionId,
    bumpType: offer.bumpType,
    bumpId: offer.bumpId,
    headline: offer.headline,
    description: offer.description,
    imageUrl: facts.imageUrl,
    price,
    currency: facts.pricingCurrency,
    amountUnit: facts.amountUnit,
  };
}

const offers = createCache<CachedOffer | null>({
  name: "order-bump.offers",
  ttlMs: 60_000,
});

/** Read-only: no row is locked, so it cannot deadlock with owner writes. */
async function loadOffer(
  executor: Executor,
  parentType: OrderBumpParentType,
  parentId: string,
): Promise<CachedOffer | null> {
  const offer = await repo.findLiveOfferByParent(
    executor,
    parentType,
    parentId,
  );
  if (!offer?.current_version_id) return null;
  const version = await repo.findVersionById(
    executor,
    offer.current_version_id,
  );
  if (!version) return null;
  return {
    offerId: offer.id,
    status: offer.status,
    versionId: version.id,
    bumpType: version.bump_type,
    bumpId: bumpIdOf(version),
    headline: version.headline,
    description: version.description,
    imageStorageKey: version.image_media_id
      ? await repo.findMediaStorageKey(executor, version.image_media_id)
      : null,
    priceAmount: version.price_amount,
    currency: version.currency,
    intlPriceAmount: version.intl_price_amount,
    intlCurrency: version.intl_currency,
    startsAt: version.starts_at?.toISOString() ?? null,
    endsAt: version.ends_at?.toISOString() ?? null,
  };
}

export interface ResolveBumpInput {
  parent: { type: OrderBumpParentType; id: string };
  userId?: string;
  pricing: Pick<
    PricingCalculation,
    "currency" | "amountUnit" | "items" | "totalAmount"
  >;
  gateway: PaymentGateway | undefined;
  now: Date;
  /** Turns a media storage key into a public URL; without it, no image. */
  storage?: {
    isCdnPublicKey(key: string): boolean;
    getPublicObjectUrl(key: string): string | undefined | null;
  };
}

export async function resolveBumpOffer(
  executor: Executor,
  input: ResolveBumpInput,
): Promise<ResolvedBump | null> {
  if (!(await isFeatureOn(executor, "order_bump"))) return null;
  const { parent, pricing } = input;
  const offer = await offers.fetch(
    `${parent.type}:${parent.id}`,
    () => loadOffer(executor, parent.type, parent.id),
    {
      tags: [repo.orderBumpTag(parent.type, parent.id)],
    },
  );
  if (!offer) return null;

  const primaryUnitPrice = pricing.items[0]?.unitPrice ?? 0;
  // Cheap refusals first: no product or enrollment reads for a dead offer.
  const early = bumpEligibility({
    offer,
    now: input.now,
    primaryUnitPrice,
    pricingTotal: pricing.totalAmount,
    pricingCurrency: pricing.currency,
    amountUnit: pricing.amountUnit,
    onSale: true,
    owned: false,
    partialRefunds: input.gateway?.partialRefunds === true,
    imageUrl: null,
  });
  if (!early) return null;

  const product = await loadProduct(executor, offer.bumpType, offer.bumpId);
  if (!product?.onSale) return null;
  // Bundle contents change after an offer is published and the offer cache is
  // not cleared by that, so the add-on is checked against the parent's
  // courses on every request: never charge twice for one course (D5).
  const parentFacts = await loadParent(executor, parent.type, parent.id);
  if (!parentFacts) return null;
  if (parentFacts.courseIds.some((id) => product.courseIds.includes(id))) {
    return null;
  }
  let owned = false;
  if (input.userId) {
    const enrolled = new Set(
      await enrollmentRepo.listUserEnrolledCourseIds(executor, input.userId),
    );
    owned = product.courseIds.some((id) => enrolled.has(id));
  }
  const imageUrl =
    offer.imageStorageKey &&
    input.storage?.isCdnPublicKey(offer.imageStorageKey)
      ? (input.storage.getPublicObjectUrl(offer.imageStorageKey) ?? null)
      : null;
  return bumpEligibility({
    offer,
    now: input.now,
    primaryUnitPrice,
    pricingTotal: pricing.totalAmount,
    pricingCurrency: pricing.currency,
    amountUnit: pricing.amountUnit,
    onSale: true,
    owned,
    partialRefunds: input.gateway?.partialRefunds === true,
    imageUrl,
  });
}
