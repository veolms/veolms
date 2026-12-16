import {
  ORDER_COUNTRY_UNKNOWN,
  toMinorUnits,
  type OrderCountryOptionsResponse,
  type OrderCourseOptionsResponse,
  type OrderFilterMode,
  type OrderKind,
  type OrderScope,
  type OrderStatsResponse,
  type OrderStatus,
} from "@veolms/contracts";
import type { Executor } from "../shared/repository.types.ts";
import type { AdminOrderFilters } from "./order-filters.sql.ts";
import * as adminRepo from "./admin-orders.repository.ts";

/** The filter fields the orders list, stats and export queries carry. */
export interface AdminOrderFilterQuery {
  status?: OrderStatus;
  statuses?: OrderStatus[];
  statusMode?: OrderFilterMode;
  courseId?: string;
  courseIds?: string[];
  courseMode?: OrderFilterMode;
  couponId?: string;
  couponIds?: string[];
  couponMode?: OrderFilterMode;
  countries?: string[];
  countryMode?: OrderFilterMode;
  kind?: OrderKind;
  from?: Date;
  to?: Date;
  search?: string;
}

/**
 * The validated query as one filter. The older single-value fields
 * (`status`, `courseId`, `couponId`) still work: each joins its list, and a
 * single `status` given with `statuses` narrows to what both allow.
 */
export function toAdminOrderFilters(
  query: AdminOrderFilterQuery,
): AdminOrderFilters {
  let statuses = query.statuses;
  let matchNothing = false;
  if (query.status) {
    statuses = statuses
      ? statuses.filter((status) => status === query.status)
      : [query.status];
    // Nothing both allow: no order can match.
    matchNothing = statuses.length === 0;
  }
  const merge = (one?: string, many?: string[]) =>
    one ? [...new Set([...(many ?? []), one])] : many;

  return {
    ...(matchNothing ? { matchNothing } : {}),
    statuses,
    statusMode: query.statusMode ?? "include",
    courseIds: merge(query.courseId, query.courseIds),
    courseMode: query.courseMode ?? "include",
    couponIds: merge(query.couponId, query.couponIds),
    couponMode: query.couponMode ?? "include",
    countries: query.countries,
    countryMode: query.countryMode ?? "include",
    kind: query.kind,
    from: query.from,
    to: query.to,
    search: query.search,
  };
}

/** A stable cache key part for `filters`. */
export function adminFiltersKey(filters: AdminOrderFilters): string {
  return JSON.stringify([
    filters.matchNothing ?? false,
    filters.statuses,
    filters.statusMode,
    filters.courseIds ? [...filters.courseIds].sort() : null,
    filters.courseMode,
    filters.couponIds ? [...filters.couponIds].sort() : null,
    filters.couponMode,
    filters.countries ? [...filters.countries].sort() : null,
    filters.countryMode,
    filters.kind,
    filters.from?.toISOString(),
    filters.to?.toISOString(),
    filters.search?.trim().toLowerCase(),
  ]);
}

/** What the Orders screen's statistics add to the existing figures. */
export async function getAdminStatsAdditions(
  database: Executor,
  scope: OrderScope,
  filters: AdminOrderFilters,
  currency: string,
): Promise<
  Pick<
    OrderStatsResponse,
    | "attempts"
    | "successfulAttempts"
    | "discountTotal"
    | "repeatBuyers"
    | "refundedOrders"
    | "free"
  >
> {
  const [extra, discounts, free] = await Promise.all([
    adminRepo.getAdminOrderExtraStats(database, scope, filters),
    adminRepo.getAdminOrderDiscountTotals(database, scope, filters),
    filters.kind === "free"
      ? adminRepo.getFreeOrderStats(database, scope, filters)
      : Promise.resolve(undefined),
  ]);
  return {
    ...extra,
    discountTotal: discounts.get(currency) ?? 0,
    ...(free ? { free } : {}),
  };
}

/**
 * The courses the Orders screen filters by, each with whether it is free,
 * its price in minor units and its picture.
 */
export async function listOrderCourseOptions(
  database: Executor,
  courseCards?: (
    courseIds: readonly string[],
  ) => Promise<ReadonlyArray<{ id: string; thumbnailUrl: string | null }>>,
): Promise<OrderCourseOptionsResponse> {
  const rows = await adminRepo.listOrderCourseOptions(database);
  let pictures = new Map<string, string | null>();
  if (courseCards && rows.length > 0) {
    try {
      const cards = await courseCards(rows.map((row) => row.id));
      pictures = new Map(cards.map((card) => [card.id, card.thumbnailUrl]));
    } catch {
      // Pictures only dress the list; the stored URL stands in.
    }
  }
  return {
    courses: rows.map((row) => {
      const currency = row.currency ?? "INR";
      const isFree = row.pricing_type !== "paid" || !row.sale_price;
      return {
        id: row.id,
        title: row.title,
        isFree,
        // Catalogue prices are whole major units.
        price: isFree ? 0 : toMinorUnits(Number(row.sale_price), currency),
        currency,
        thumbnailUrl: pictures.get(row.id) ?? row.thumbnail_url ?? null,
      };
    }),
  };
}

/** The buyer countries seen across the academy's orders, most common first. */
export async function listOrderCountryOptions(
  database: Executor,
): Promise<OrderCountryOptionsResponse> {
  const rows = await adminRepo.listOrderCountryOptions(database);
  // One entry per code: stored values are trimmed and uppercased, and
  // anything that isn't a country (empty, "XX") counts as unknown.
  const counts = new Map<string, number>();
  for (const row of rows) {
    const raw = row.country?.trim().toUpperCase() ?? "";
    const code =
      /^[A-Z]{2}$/.test(raw) && raw !== "XX" ? raw : ORDER_COUNTRY_UNKNOWN;
    counts.set(code, (counts.get(code) ?? 0) + Number(row.order_count));
  }
  return {
    countries: [...counts]
      .map(([code, orderCount]) => ({ code, orderCount }))
      // Countries by how many orders, unknown last (as the query orders).
      .sort(
        (a, b) =>
          Number(a.code === ORDER_COUNTRY_UNKNOWN) -
            Number(b.code === ORDER_COUNTRY_UNKNOWN) ||
          b.orderCount - a.orderCount ||
          a.code.localeCompare(b.code),
      ),
  };
}
