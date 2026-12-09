import {
  ORDERS_COLLAPSE_THRESHOLD,
  type OrdersListQuery,
  type OrderScope,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";

export type AdminOrderPageFetchPlan =
  | { kind: "empty" }
  | { kind: "single"; offset: number; limit: number }
  | {
      kind: "window";
      head: { offset: number; limit: number };
      tail: { offset: number; limit: number };
    };

/**
 * Validates optional progressive window (`windowHead`+`windowTail`) and middle
 * slice (`sliceOffset`+`sliceLimit`) pagination parameters before querying.
 */
export function validatePagedOrderSliceOptions(
  scope: OrderScope,
  options: Pick<
    OrdersListQuery,
    | "page"
    | "limit"
    | "windowHead"
    | "windowTail"
    | "sliceOffset"
    | "sliceLimit"
  >,
): void {
  const hasHead = options.windowHead !== undefined;
  const hasTail = options.windowTail !== undefined;
  const hasSliceOffset = options.sliceOffset !== undefined;
  const hasSliceLimit = options.sliceLimit !== undefined;

  if (!hasHead && !hasTail && !hasSliceOffset && !hasSliceLimit) {
    return;
  }

  if (!options.page || scope.type !== "academy") {
    throw new AppError(
      400,
      "INVALID_PAGINATION_SLICE",
      "Progressive window and slice pagination require admin page pagination.",
    );
  }

  if (hasHead !== hasTail) {
    throw new AppError(
      400,
      "INVALID_PAGINATION_WINDOW",
      "Both windowHead and windowTail must be provided together.",
    );
  }

  if (hasSliceOffset !== hasSliceLimit) {
    throw new AppError(
      400,
      "INVALID_PAGINATION_SLICE",
      "Both sliceOffset and sliceLimit must be provided together.",
    );
  }

  if (hasHead && hasSliceOffset) {
    throw new AppError(
      400,
      "INVALID_PAGINATION_SLICE",
      "Cannot combine windowHead/windowTail with sliceOffset/sliceLimit.",
    );
  }

  if (
    options.sliceOffset !== undefined &&
    options.sliceOffset >= options.limit
  ) {
    throw new AppError(
      400,
      "INVALID_PAGINATION_SLICE",
      "sliceOffset must be smaller than limit.",
    );
  }
}

/**
 * Computes the bounded SQL offset/limit plan for a numbered admin Orders page
 * so large pages (> 25 rows) only load their top/bottom window or requested
 * middle slice from PostgreSQL.
 */
export function planAdminOrderPageFetch(input: {
  page: number;
  pageSize: number;
  total: number;
  windowHead?: number;
  windowTail?: number;
  sliceOffset?: number;
  sliceLimit?: number;
}): AdminOrderPageFetchPlan {
  const pageOffset = (input.page - 1) * input.pageSize;
  const pageRowsTotal = Math.max(
    0,
    Math.min(input.pageSize, input.total - pageOffset),
  );
  if (pageRowsTotal === 0) {
    return { kind: "empty" };
  }

  if (input.sliceOffset !== undefined && input.sliceLimit !== undefined) {
    const offsetInPage = Math.min(input.sliceOffset, pageRowsTotal);
    const count = Math.max(
      0,
      Math.min(input.sliceLimit, pageRowsTotal - offsetInPage),
    );
    if (count === 0) {
      return { kind: "empty" };
    }
    return {
      kind: "single",
      offset: pageOffset + offsetInPage,
      limit: count,
    };
  }

  if (
    input.windowHead !== undefined &&
    input.windowTail !== undefined &&
    pageRowsTotal > ORDERS_COLLAPSE_THRESHOLD &&
    pageRowsTotal > input.windowHead + input.windowTail
  ) {
    return {
      kind: "window",
      head: { offset: pageOffset, limit: input.windowHead },
      tail: {
        offset: pageOffset + pageRowsTotal - input.windowTail,
        limit: input.windowTail,
      },
    };
  }

  return {
    kind: "single",
    offset: pageOffset,
    limit: pageRowsTotal,
  };
}
