import type {
  OrderBumpOfferView,
  OrderBumpParentType,
  OrderBumpStats,
  OrderBumpVersionView,
  OrderBumpWarning,
  ValidationIssue,
} from "@veolms/contracts";
import type { OrderBumpOfferVersionTable } from "@veolms/database";
import type { Selectable } from "kysely";
import { httpError } from "../../../lib/errors.ts";
import type { AppServices } from "../../../services/index.ts";
import {
  courseSaleState,
  resolveCoursePricing,
  resolveInternationalCharge,
} from "../pricing/purchasable.ts";
import { minorUnitsPerMajor } from "../shared/currency.ts";
import type { Executor } from "../shared/repository.types.ts";
import * as repo from "./order-bump.repository.ts";

export type Version = Selectable<OrderBumpOfferVersionTable>;
export type Offer = NonNullable<Awaited<ReturnType<typeof repo.findOfferById>>>;

/** What a parent sells in: its domestic currency and the international one. */
export interface ParentFacts {
  currency: string;
  intlCurrency: string | null;
  courseIds: string[];
}

/** A product that may be the add-on: title, price, whether it is on sale. */
export interface ProductFacts {
  title: string;
  currency: string;
  normalPrice: number;
  onSale: boolean;
  courseIds: string[];
}

export const invalid = (
  issues: ValidationIssue[],
  message = "Invalid offer.",
) => httpError(400, "ORDER_BUMP_INVALID", message, issues);

export const notFound = () =>
  httpError(404, "ORDER_BUMP_NOT_FOUND", "This offer does not exist.");

export const parentOf = (offer: Offer) => ({
  type: offer.parent_type,
  id: (offer.parent_course_id ?? offer.parent_bundle_id) as string,
});

export async function loadParent(
  database: Executor,
  type: OrderBumpParentType,
  id: string,
): Promise<ParentFacts | null> {
  if (type === "course") {
    const course = await repo.findParentCourse(database, id);
    if (!course) return null;
    return {
      currency: course.currency ?? "INR",
      intlCurrency: resolveInternationalCharge(course)?.currency ?? null,
      courseIds: [course.id],
    };
  }
  const bundle = await repo.findParentBundle(database, id);
  if (!bundle) return null;
  return {
    currency: bundle.currency,
    intlCurrency: null,
    courseIds: await repo.listBundleCourseIds(database, id),
  };
}

export async function loadProduct(
  database: Executor,
  type: OrderBumpParentType,
  id: string,
): Promise<ProductFacts | null> {
  if (type === "course") {
    const course = await repo.findParentCourse(database, id);
    if (!course) return null;
    return {
      title: course.title,
      currency: course.currency ?? "INR",
      normalPrice: resolveCoursePricing(
        course.pricing_type === null
          ? null
          : {
              pricing_type: course.pricing_type,
              price: course.price ?? 0,
              sale_price: course.sale_price,
            },
      ).catalogPrice,
      onSale: courseSaleState(course.status) === "on_sale",
      courseIds: [course.id],
    };
  }
  const bundle = await repo.findParentBundle(database, id);
  if (!bundle) return null;
  return {
    title: bundle.title,
    currency: bundle.currency,
    normalPrice: bundle.price,
    onSale: bundle.status === "published",
    courseIds: await repo.listBundleCourseIds(database, id),
  };
}

export const bumpIdOf = (
  version: Pick<Version, "bump_course_id" | "bump_bundle_id">,
) => (version.bump_course_id ?? version.bump_bundle_id) as string;

/** Builds the owner-facing views of an offer: versions, warnings, stats. */
export function createOrderBumpViews(services: Pick<AppServices, "storage">) {
  function imageUrlFor(storageKey: string | null): string | null {
    if (!storageKey || !services.storage.isCdnPublicKey(storageKey)) {
      return null;
    }
    return services.storage.getPublicObjectUrl(storageKey) ?? null;
  }

  async function versionView(
    executor: Executor,
    version: Version,
  ): Promise<OrderBumpVersionView> {
    const product = await loadProduct(
      executor,
      version.bump_type,
      bumpIdOf(version),
    );
    const storageKey = version.image_media_id
      ? await repo.findMediaStorageKey(executor, version.image_media_id)
      : null;
    return {
      id: version.id,
      version: version.version,
      bumpType: version.bump_type,
      bumpId: bumpIdOf(version),
      headline: version.headline,
      description: version.description,
      imageMediaId: version.image_media_id,
      imageUrl: imageUrlFor(storageKey),
      bumpTitle: product?.title ?? "",
      price: version.price_amount,
      currency: version.currency,
      intlPrice: version.intl_price_amount,
      intlCurrency: version.intl_currency,
      startsAt: version.starts_at?.toISOString() ?? null,
      endsAt: version.ends_at?.toISOString() ?? null,
    };
  }

  async function warningsFor(
    executor: Executor,
    offer: Offer,
    version: Version,
  ): Promise<OrderBumpWarning[]> {
    const warnings: OrderBumpWarning[] = [];
    const product = await loadProduct(
      executor,
      version.bump_type,
      bumpIdOf(version),
    );
    if (!product?.onSale) warnings.push("bump_unavailable");
    if (
      product &&
      product.currency === version.currency &&
      version.price_amount >=
        product.normalPrice * minorUnitsPerMajor(product.currency)
    ) {
      warnings.push("price_not_below_normal");
    }
    const { type, id } = parentOf(offer);
    const parent = await loadParent(executor, type, id);
    if (parent && parent.currency !== version.currency) {
      warnings.push("currency_mismatch");
    }
    if (
      parent &&
      product &&
      parent.courseIds.some((courseId) => product.courseIds.includes(courseId))
    ) {
      warnings.push("overlap");
    }
    return warnings;
  }

  async function statsFor(
    executor: Executor,
    offerId: string,
  ): Promise<OrderBumpStats> {
    const report = await repo.loadOfferStats(executor, offerId);
    const accepted = report.revenue.reduce((sum, row) => sum + row.accepted, 0);
    return {
      offered: report.offered,
      accepted,
      takeRatePercent:
        report.offered === 0
          ? null
          : Math.round((accepted / report.offered) * 1000) / 10,
      revenue: report.revenue.map(({ currency, amount, refunded }) => ({
        currency,
        amount,
        refunded,
      })),
    };
  }

  async function offerView(
    executor: Executor,
    offer: Offer,
  ): Promise<OrderBumpOfferView> {
    const current = offer.current_version_id
      ? await repo.findVersionById(executor, offer.current_version_id)
      : undefined;
    const draft = await repo.findDraftVersion(executor, offer.id);
    const shown = draft ?? current;
    return {
      id: offer.id,
      status: offer.status,
      published: current ? await versionView(executor, current) : null,
      draft: draft ? await versionView(executor, draft) : null,
      warnings: shown ? await warningsFor(executor, offer, shown) : [],
      stats: await statsFor(executor, offer.id),
    };
  }

  return { offerView };
}
