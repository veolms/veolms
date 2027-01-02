import type {
  LearnerOrder,
  OrderCountryOptionsResponse,
  OrderCourseOptionsResponse,
  OrderItemSummary,
  OrderResponse,
  OrdersListResponse,
  OrdersListQuery,
  OrderScope,
  OrderStatsQuery,
  OrderStatsResponse,
} from "@veolms/contracts";
import { decodeOrderCursor, encodeOrderCursor } from "@veolms/contracts";
import type { Executor } from "../shared/repository.types.ts";
import { CommerceErrors } from "../shared/commerce.errors.ts";
import { AppError } from "../../../lib/errors.ts";
import {
  createStudentsService,
  type StudentsService,
} from "../../students/index.ts";
import { createCache } from "@veolms/api-core";
import { getAcademyId } from "../../auth/index.ts";
import * as emiRepo from "../emi/emi.repository.ts";
import * as orderRepo from "./order.repository.ts";
import * as adminRepo from "./admin-orders.repository.ts";
import {
  planAdminOrderPageFetch,
  validatePagedOrderSliceOptions,
} from "./admin-orders-pagination.ts";
import {
  listOrderIdsWithPendingRefund,
  sumProcessedRefundsByOrderIds,
} from "../refunds/refund.repository.ts";
import {
  adminOrderConditions,
  allOf,
  type AdminOrderFilters,
} from "./order-filters.sql.ts";
import {
  adminFiltersKey,
  getAdminStatsAdditions,
  listOrderCountryOptions,
  listOrderCourseOptions,
  toAdminOrderFilters,
  type AdminOrderFilterQuery,
} from "./admin-orders.service.ts";
import { ORDERS_CSV_HEADER, orderCsvRow } from "./orders-csv.ts";
import { toAdminOrder, toLearnerOrder } from "./order.mapper.ts";
import {
  createRefundEligibilityService,
  toLearnerOrderRefund,
} from "../refunds/refund-eligibility.service.ts";

export interface OrderService {
  getOrderById(scope: OrderScope, orderId: string): Promise<OrderResponse>;
  listOrders(
    scope: OrderScope,
    options: OrdersListQuery,
  ): Promise<OrdersListResponse>;
  getOrderStats(
    scope: OrderScope,
    filters: OrderStatsQuery,
  ): Promise<OrderStatsResponse>;
  /**
   * Day-bucketed net revenue for the currency `getOrderStats` would resolve
   * for the same filters — callers needing both a trend and its totals
   * (dashboards) should call getOrderStats first and pass its `currency`
   * here, so the two agree on which currency is being shown.
   */
  getRevenueTrend(
    scope: OrderScope,
    filters: orderRepo.RevenueTrendFilters,
  ): Promise<orderRepo.RevenueTrendPoint[]>;
  /** The raw per-currency row (exposes grossPaid, which the derived
   * OrderStatsResponse above intentionally doesn't) for the currency that
   * would be resolved for these filters. */
  getRawStatsForCourses(
    scope: OrderScope,
    filters: {
      courseId?: string | string[];
      from?: Date;
      to?: Date;
      toExclusive?: Date;
      currency?: string;
    },
  ): Promise<orderRepo.OrderStatsRow>;
  getOrderStatusFunnel(
    scope: OrderScope,
    filters: {
      from?: Date;
      to?: Date;
      toExclusive?: Date;
      courseId?: string | string[];
    },
  ): Promise<{ created: number; paid: number; refunded: number }>;
  /** The scope admin-view requests run under (single academy per deployment). */
  getAcademyScope(): Promise<OrderScope>;
  /** The courses the academy Orders screen filters by. */
  listCourseOptions(): Promise<OrderCourseOptionsResponse>;
  /** The buyer countries represented in the academy's orders. */
  listCountryOptions(): Promise<OrderCountryOptionsResponse>;
  /**
   * Every order matching the filters as CSV lines (header first), newest
   * first, at most ORDERS_CSV_MAX_ROWS of them.
   */
  exportOrdersCsv(
    scope: OrderScope,
    query: AdminOrderFilterQuery,
  ): AsyncGenerator<string>;
}

/** Most orders one CSV export holds. */
export const ORDERS_CSV_MAX_ROWS = 20_000;
const ORDERS_CSV_BATCH = 500;

/**
 * Order figures for the dashboards, which poll them: each is an aggregate
 * over every matching order. Shared by every order service in the process;
 * figures can trail a new order or refund by up to the TTL.
 */
const orderStats = createCache<OrderStatsResponse>({
  name: "commerce.order-stats",
  ttlMs: 30_000,
  maxEntries: 200,
  maxBytes: 512 * 1024,
});

export function createOrderService({
  database,
  studentsService = createStudentsService({ database }),
  courseCards,
  log,
}: {
  database: Executor;
  /** The server's log, for what goes wrong without failing the request. */
  log?: { error(details: object, message: string): void };
  studentsService?: Pick<StudentsService, "resolveStudentAvatars">;
  /**
   * The courses' pictures (the course module's `listCourseCardsByIds`),
   * for purchase history. Passed in by the routes: the course module
   * itself depends on commerce. Without it, orders carry no pictures.
   */
  courseCards?: (courseIds: readonly string[]) => Promise<
    ReadonlyArray<{
      id: string;
      thumbnailUrl: string | null;
      thumbnailSrcSet: ReadonlyArray<{ url: string; width: number }>;
    }>
  >;
}): OrderService {
  const refundEligibility = createRefundEligibilityService({ database });

  /**
   * A learner's orders with each item's course picture: the course it
   * opens, for part of a course. One lookup for the whole page.
   */
  async function withThumbnails(
    orders: LearnerOrder[],
  ): Promise<LearnerOrder[]> {
    const courseOf = (item: OrderItemSummary) =>
      item.opensCourseId ?? item.courseId;
    const courseIds = [
      ...new Set(
        orders.flatMap((order) =>
          order.items.flatMap((item) => courseOf(item) ?? []),
        ),
      ),
    ];
    if (!courseCards || courseIds.length === 0) return orders;
    let found: Awaited<ReturnType<typeof courseCards>>;
    try {
      found = await courseCards(courseIds);
    } catch {
      // Pictures only dress the list: without them it is still the list.
      return orders;
    }
    const cards = new Map(found.map((card) => [card.id, card]));
    return orders.map((order) => ({
      ...order,
      items: order.items.map((item) => {
        const card = cards.get(courseOf(item) ?? "");
        if (!card?.thumbnailUrl) return item;
        return {
          ...item,
          thumbnail: {
            url: card.thumbnailUrl,
            srcSet: card.thumbnailSrcSet.map(({ url, width }) => ({
              url,
              width,
            })),
          },
        };
      }),
    }));
  }

  /**
   * A learner's orders with their refund option, on each paid purchase
   * that has one (see refund-eligibility.ts). The option only adds to the
   * list: should working it out fail, the list is still the list.
   */
  async function withRefundOptions(
    userId: string,
    orders: LearnerOrder[],
  ): Promise<LearnerOrder[]> {
    let assessments: Awaited<ReturnType<typeof refundEligibility.assessOrders>>;
    try {
      assessments = await refundEligibility.assessOrders(
        userId,
        orders.map((order) => order.id),
      );
    } catch (err) {
      // Not silent: without this, refunds would quietly stop being offered.
      log?.error(
        { err, userId },
        "refund options could not be worked out; purchase history shows none",
      );
      return orders;
    }
    return orders.map((order) => {
      const assessment = assessments.get(order.id);
      return assessment
        ? { ...order, refund: toLearnerOrderRefund(assessment) }
        : order;
    });
  }

  async function getOrderById(
    scope: OrderScope,
    orderId: string,
  ): Promise<OrderResponse> {
    const order = await orderRepo.findOrderById(database, orderId, scope);
    if (!order) {
      throw CommerceErrors.ORDER_NOT_FOUND(orderId);
    }

    // Defensive assertion in service layer
    if (scope.type === "user" && order.user_id !== scope.id) {
      throw CommerceErrors.ORDER_NOT_FOUND(orderId);
    }

    const [items, payments, users, coupons, refundWaiting, refunded] =
      await Promise.all([
        orderRepo.listOrderItemSummariesByOrderIds(database, [order.id]),
        orderRepo.listPaymentsForOrders(database, [order.id]),
        scope.type === "academy"
          ? orderRepo.listUsersByIds(database, [order.user_id])
          : Promise.resolve([]),
        scope.type === "academy" && order.coupon_id
          ? orderRepo.listCouponCodesByIds(database, [order.coupon_id])
          : Promise.resolve([]),
        scope.type === "academy"
          ? listOrderIdsWithPendingRefund(database, [order.id])
          : Promise.resolve(new Set<string>()),
        sumProcessedRefundsByOrderIds(database, [order.id]),
      ]);

    const emi = (await emiRepo.listOrderEmis(database, [order.id])).get(
      order.id,
    );

    if (scope.type === "user") {
      const [learnerOrder] = await withRefundOptions(
        scope.id,
        await withThumbnails([
          toLearnerOrder(order, items, payments[0], refunded.get(order.id)),
        ]),
      );
      return { ...learnerOrder!, ...(emi ? { emi } : {}) };
    }

    const avatarUrls = await resolveAvatarUrls(users);
    return {
      ...toAdminOrder(order, items, {
        user: users[0],
        avatarUrl: avatarUrls.get(order.user_id) ?? null,
        couponCode: coupons[0]?.code,
        payment: payments[0],
        refundWaiting: refundWaiting.has(order.id),
        refundedAmount: refunded.get(order.id),
      }),
      ...(emi ? { emi } : {}),
    };
  }

  /** Same avatar the student screens show, resolved for a page of buyers. */
  async function resolveAvatarUrls(
    users: Awaited<ReturnType<typeof orderRepo.listUsersByIds>>,
  ) {
    return await studentsService.resolveStudentAvatars(
      users.map((user) => ({
        id: user.id,
        avatarDataUrl: user.avatar_data_url,
      })),
    );
  }

  async function listOrders(
    scope: OrderScope,
    options: OrdersListQuery,
  ): Promise<OrdersListResponse> {
    const { limit, sortOrder } = options;

    let decodedCursor;
    if (options.cursor) {
      try {
        decodedCursor = decodeOrderCursor(options.cursor, sortOrder);
      } catch (err: unknown) {
        throw new AppError(
          400,
          "INVALID_CURSOR",
          err instanceof Error
            ? err.message
            : "The pagination cursor is invalid.",
        );
      }
    }

    validatePagedOrderSliceOptions(scope, options);

    // Paged by number (the academy Orders screen): every filter, plus a total.
    if (options.page && scope.type === "academy") {
      const filters = toAdminOrderFilters(options);
      const total = await adminRepo.countAdminOrders(database, scope, filters);
      const plan = planAdminOrderPageFetch({
        page: options.page,
        pageSize: limit,
        total,
        windowHead: options.windowHead,
        windowTail: options.windowTail,
        sliceOffset: options.sliceOffset,
        sliceLimit: options.sliceLimit,
      });

      if (plan.kind === "empty") {
        return { orders: [], nextCursor: null, total };
      }

      if (plan.kind === "window") {
        const [headRows, tailRows] = await Promise.all([
          adminRepo.listAdminOrdersSlice(database, scope, filters, {
            ...plan.head,
            sortOrder,
          }),
          adminRepo.listAdminOrdersSlice(database, scope, filters, {
            ...plan.tail,
            sortOrder,
          }),
        ]);
        const page = await toListPage(scope, [...headRows, ...tailRows], null);
        return {
          ...page,
          total,
          window: {
            headCount: headRows.length,
            tailCount: tailRows.length,
          },
        };
      }

      const rows = await adminRepo.listAdminOrdersSlice(
        database,
        scope,
        filters,
        {
          ...plan,
          sortOrder,
        },
      );
      const page = await toListPage(scope, rows, null);
      return { ...page, total };
    }

    const exclusiveStatuses = options.statusMode === "exclude";
    const rows = await orderRepo.listOrders(database, scope, {
      cursor: decodedCursor,
      limit,
      search: options.search,
      courseId: options.courseId,
      couponId: options.couponId,
      status: options.status,
      statuses: exclusiveStatuses ? undefined : options.statuses,
      from: options.from,
      to: options.to,
      sortOrder,
      // The Orders screen's further filters, by cursor too.
      where: allOf(
        adminOrderConditions(scope, {
          courseIds: options.courseIds,
          courseMode: options.courseMode,
          couponIds: options.couponIds,
          couponMode: options.couponMode,
          countries: options.countries,
          countryMode: options.countryMode,
          kind: options.kind,
          ...(exclusiveStatuses
            ? { statuses: options.statuses, statusMode: "exclude" as const }
            : {}),
        }),
      ),
    });

    const hasNextPage = rows.length > limit;
    const pageRows = hasNextPage ? rows.slice(0, limit) : rows;

    const lastOrder = pageRows[pageRows.length - 1];
    const nextCursor =
      hasNextPage && lastOrder
        ? encodeOrderCursor({
            id: lastOrder.id,
            // Full-precision text from Postgres, not `created_at.toISOString()`,
            // which would drop the microseconds the seek predicate compares on.
            createdAt: lastOrder.created_at_cursor,
            sortOrder,
          })
        : null;
    return await toListPage(scope, pageRows, nextCursor);
  }

  /** A page of order rows with their items, buyers, coupons and payments. */
  async function toListPage(
    scope: OrderScope,
    pageRows: Awaited<ReturnType<typeof adminRepo.listAdminOrdersPage>>,
    nextCursor: string | null,
  ): Promise<OrdersListResponse> {
    if (pageRows.length === 0) {
      return { orders: [], nextCursor: null };
    }

    const orderIds = pageRows.map((o) => o.id);
    const userIds = [...new Set(pageRows.map((o) => o.user_id))];
    const couponIds = [
      ...new Set(
        pageRows
          .map((o) => o.coupon_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    // Batch load relations in parallel
    const [allItems, payments, users, coupons, refundWaiting, refunded] =
      await Promise.all([
        orderRepo.listOrderItemSummariesByOrderIds(database, orderIds),
        orderRepo.listPaymentsForOrders(database, orderIds),
        scope.type === "academy"
          ? orderRepo.listUsersByIds(database, userIds)
          : Promise.resolve([]),
        scope.type === "academy" && couponIds.length > 0
          ? orderRepo.listCouponCodesByIds(database, couponIds)
          : Promise.resolve([]),
        scope.type === "academy"
          ? listOrderIdsWithPendingRefund(database, orderIds)
          : Promise.resolve(new Set<string>()),
        sumProcessedRefundsByOrderIds(database, orderIds),
      ]);

    // Index batch loaded relations
    const itemsByOrderId = new Map<string, typeof allItems>();
    for (const item of allItems) {
      const list = itemsByOrderId.get(item.order_id) ?? [];
      list.push(item);
      itemsByOrderId.set(item.order_id, list);
    }

    const emis = await emiRepo.listOrderEmis(database, orderIds);
    const emiOf = (orderId: string) => {
      const emi = emis.get(orderId);
      return emi ? { emi } : {};
    };

    // One row per order (see listPaymentsForOrders).
    const paymentsByOrderId = new Map(payments.map((p) => [p.order_id, p]));

    if (scope.type === "user") {
      return {
        orders: await withRefundOptions(
          scope.id,
          await withThumbnails(
            pageRows.map((order) => ({
              ...toLearnerOrder(
                order,
                itemsByOrderId.get(order.id) ?? [],
                paymentsByOrderId.get(order.id),
                refunded.get(order.id),
              ),
              ...emiOf(order.id),
            })),
          ),
        ),
        nextCursor,
      };
    }

    const usersById = new Map(users.map((u) => [u.id, u]));
    const couponCodesById = new Map(coupons.map((c) => [c.id, c.code]));
    const avatarUrls = await resolveAvatarUrls(users);

    return {
      orders: pageRows.map((order) => ({
        ...toAdminOrder(order, itemsByOrderId.get(order.id) ?? [], {
          user: usersById.get(order.user_id),
          avatarUrl: avatarUrls.get(order.user_id) ?? null,
          couponCode: order.coupon_id
            ? couponCodesById.get(order.coupon_id)
            : undefined,
          payment: paymentsByOrderId.get(order.id),
          refundWaiting: refundWaiting.has(order.id),
          refundedAmount: refunded.get(order.id),
        }),
        ...emiOf(order.id),
      })),
      nextCursor,
    };
  }

  async function getOrderStats(
    scope: OrderScope,
    filters: OrderStatsQuery,
  ): Promise<OrderStatsResponse> {
    const requestedCurrency = filters.currency?.toUpperCase();
    const adminFilters = toAdminOrderFilters(filters);

    // Concurrent identical calls share one query; failures are not kept.
    const cacheKey = JSON.stringify([
      scope.type,
      scope.id,
      requestedCurrency,
      adminFiltersKey(adminFilters),
    ]);
    return await orderStats.fetch(cacheKey, () =>
      computeOrderStats(scope, adminFilters, requestedCurrency),
    );
  }

  async function computeOrderStats(
    scope: OrderScope,
    filters: AdminOrderFilters,
    requestedCurrency: string | undefined,
  ): Promise<OrderStatsResponse> {
    const rows = await orderRepo.getOrderStatsByCurrency(database, scope, {
      where: allOf(adminOrderConditions(scope, filters)),
    });
    const selected = requestedCurrency
      ? rows.find((row) => row.currency === requestedCurrency)
      : [...rows].sort(
          (a, b) =>
            b.totalOrders - a.totalOrders ||
            a.currency.localeCompare(b.currency),
        )[0];

    const currency = selected?.currency ?? requestedCurrency ?? "INR";
    const additions = await getAdminStatsAdditions(
      database,
      scope,
      filters,
      currency,
    );

    return {
      // Successful orders only: gross paid − partial refunds on those orders.
      netRevenue: selected
        ? selected.grossPaid - selected.refundedAgainstPaid
        : 0,
      totalEarnings: selected?.totalEarnings ?? 0,
      totalOrders: selected?.totalOrders ?? 0,
      uniqueBuyers: selected?.uniqueBuyers ?? 0,
      refundedAmount: selected?.refundedAmount ?? 0,
      currency,
      ...additions,
    };
  }

  async function getRawStatsForCourses(
    scope: OrderScope,
    filters: {
      courseId?: string | string[];
      from?: Date;
      to?: Date;
      toExclusive?: Date;
      currency?: string;
    },
  ): Promise<orderRepo.OrderStatsRow> {
    const rows = await orderRepo.getOrderStatsByCurrency(database, scope, {
      courseId: filters.courseId,
      from: filters.from,
      to: filters.to,
      toExclusive: filters.toExclusive,
    });
    const requestedCurrency = filters.currency?.toUpperCase();
    const selected = requestedCurrency
      ? rows.find((row) => row.currency === requestedCurrency)
      : [...rows].sort(
          (a, b) =>
            b.totalOrders - a.totalOrders ||
            a.currency.localeCompare(b.currency),
        )[0];
    return (
      selected ?? {
        currency: requestedCurrency ?? "INR",
        totalOrders: 0,
        uniqueBuyers: 0,
        grossPaid: 0,
        totalEarnings: 0,
        refundedAmount: 0,
        refundedAgainstPaid: 0,
      }
    );
  }

  async function getOrderStatusFunnel(
    scope: OrderScope,
    filters: {
      from?: Date;
      to?: Date;
      toExclusive?: Date;
      courseId?: string | string[];
    },
  ) {
    return await orderRepo.getOrderStatusFunnel(database, scope, filters);
  }

  async function getRevenueTrend(
    scope: OrderScope,
    filters: orderRepo.RevenueTrendFilters,
  ): Promise<orderRepo.RevenueTrendPoint[]> {
    return await orderRepo.getRevenueTrend(database, scope, filters);
  }

  async function getAcademyScope(): Promise<OrderScope> {
    const academyId = await getAcademyId(database);
    if (!academyId) {
      throw new AppError(
        500,
        "ACADEMY_NOT_FOUND",
        "Academy is not configured.",
      );
    }
    return { type: "academy", id: academyId };
  }

  async function* exportOrdersCsv(
    scope: OrderScope,
    query: AdminOrderFilterQuery,
  ): AsyncGenerator<string> {
    const filters = toAdminOrderFilters(query);
    yield ORDERS_CSV_HEADER.join(",");
    for (
      let page = 1;
      page * ORDERS_CSV_BATCH <= ORDERS_CSV_MAX_ROWS;
      page += 1
    ) {
      const rows = await adminRepo.listAdminOrdersPage(
        database,
        scope,
        filters,
        { number: page, size: ORDERS_CSV_BATCH, sortOrder: "desc" },
      );
      const { orders } = await toListPage(scope, rows, null);
      for (const order of orders) {
        if ("admin" in order) yield orderCsvRow(order);
      }
      if (rows.length < ORDERS_CSV_BATCH) return;
    }
  }

  return {
    listCourseOptions: () => listOrderCourseOptions(database, courseCards),
    listCountryOptions: () => listOrderCountryOptions(database),
    exportOrdersCsv,
    getOrderById,
    listOrders,
    getOrderStats,
    getRawStatsForCourses,
    getOrderStatusFunnel,
    getRevenueTrend,
    getAcademyScope,
  };
}
