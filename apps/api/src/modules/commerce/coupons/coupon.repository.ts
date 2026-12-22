import { sql } from "kysely";
import type { CouponSort, CouponStatus } from "@veolms/contracts";
import type {
  CouponDiscountRuleTarget,
  CouponDiscountType,
} from "@veolms/database";
import type { Executor } from "../shared/repository.types.ts";
import { fuzzyMatchesAny } from "../../../lib/fuzzy-search.ts";
import { exactCursorTimestamp } from "../../../lib/keyset.ts";
import { escapeLikePattern } from "../../../lib/like-pattern.ts";

export async function findCouponByCode(database: Executor, code: string) {
  return await database
    .selectFrom("coupons")
    .selectAll()
    .where("code", "=", code.toUpperCase())
    .executeTakeFirst();
}

export async function findCouponById(database: Executor, id: string) {
  return await database
    .selectFrom("coupons")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
}

/**
 * Loads a coupon under a row lock, serialising every limit check for it.
 * Must be called inside a transaction.
 */
export async function findCouponByIdForUpdate(database: Executor, id: string) {
  return await database
    .selectFrom("coupons")
    .selectAll()
    .where("id", "=", id)
    .forUpdate()
    .executeTakeFirst();
}

export async function countCouponRedemptionsGlobal(
  database: Executor,
  couponId: string,
) {
  const result = await database
    .selectFrom("coupon_redemptions")
    .select((eb) => eb.fn.count("id").as("count"))
    .where("coupon_id", "=", couponId)
    .executeTakeFirst();

  return Number(result?.count ?? 0);
}

export async function countCouponRedemptionsByUser(
  database: Executor,
  couponId: string,
  userId: string,
) {
  const result = await database
    .selectFrom("coupon_redemptions")
    .select((eb) => eb.fn.count("id").as("count"))
    .where("coupon_id", "=", couponId)
    .where("user_id", "=", userId)
    .executeTakeFirst();

  return Number(result?.count ?? 0);
}

export type InsertCouponRedemptionResult =
  | {
      success: true;
      redemption: {
        id: string;
        coupon_id: string;
        user_id: string;
        order_id: string;
        discount_amount: number;
        created_at: Date;
      };
    }
  | { success: false; reason: "global_limit_reached" | "user_limit_reached" };

/**
 * Atomically checks the global and per-user usage limits and inserts a redemption.
 * Locks the coupon row with SELECT FOR UPDATE to prevent concurrent over-redemption across simultaneous requests.
 * Returns structured result indicating success or the specific limit reason that failed.
 * Must be called inside a transaction.
 */
export async function insertCouponRedemptionIfLimitNotReached(
  database: Executor,
  values: {
    id: string;
    coupon_id: string;
    user_id: string;
    order_id: string;
    discount_amount: number;
    global_usage_limit: number | null;
    per_user_limit?: number | null;
    created_at?: Date;
  },
): Promise<InsertCouponRedemptionResult> {
  const { global_usage_limit, per_user_limit, ...insertValues } = values;

  // Lock the coupon row to serialize concurrent limit checks
  await database
    .selectFrom("coupons")
    .select("id")
    .where("id", "=", values.coupon_id)
    .forUpdate()
    .executeTakeFirst();

  // If already redeemed for this exact order (e.g. idempotent retry), succeed with existing record
  const existingForOrder = await database
    .selectFrom("coupon_redemptions")
    .selectAll()
    .where("coupon_id", "=", values.coupon_id)
    .where("order_id", "=", values.order_id)
    .executeTakeFirst();

  if (existingForOrder) {
    return { success: true, redemption: existingForOrder };
  }

  if (global_usage_limit !== null && global_usage_limit !== undefined) {
    const globalCountResult = await database
      .selectFrom("coupon_redemptions")
      .select((eb) => eb.fn.countAll<number>().as("count"))
      .where("coupon_id", "=", values.coupon_id)
      .executeTakeFirst();

    const currentGlobalCount = Number(globalCountResult?.count ?? 0);
    if (currentGlobalCount >= global_usage_limit) {
      return { success: false, reason: "global_limit_reached" };
    }
  }

  if (per_user_limit !== null && per_user_limit !== undefined) {
    const userCountResult = await database
      .selectFrom("coupon_redemptions")
      .select((eb) => eb.fn.countAll<number>().as("count"))
      .where("coupon_id", "=", values.coupon_id)
      .where("user_id", "=", values.user_id)
      .executeTakeFirst();

    const currentUserCount = Number(userCountResult?.count ?? 0);
    if (currentUserCount >= per_user_limit) {
      return { success: false, reason: "user_limit_reached" };
    }
  }

  const inserted = await database
    .insertInto("coupon_redemptions")
    .values(insertValues)
    .onConflict((oc) => oc.columns(["coupon_id", "order_id"]).doNothing())
    .returningAll()
    .executeTakeFirst();

  if (inserted) {
    return { success: true, redemption: inserted };
  }

  const recheck = await database
    .selectFrom("coupon_redemptions")
    .selectAll()
    .where("coupon_id", "=", values.coupon_id)
    .where("order_id", "=", values.order_id)
    .executeTakeFirst();

  if (recheck) {
    return { success: true, redemption: recheck };
  }

  return { success: false, reason: "global_limit_reached" };
}

export async function insertCoupon(
  database: Executor,
  values: {
    id: string;
    code: string;
    description?: string | null;
    discount_type: CouponDiscountType;
    discount_value: number;
    max_discount_amount?: number | null;
    min_order_amount?: number;
    starts_at: Date;
    expires_at: Date;
    global_usage_limit?: number | null;
    per_user_limit?: number;
    is_active?: boolean;
    restricted_course_ids?: string[] | null;
    restricted_bundle_ids?: string[] | null;
    created_by?: string | null;
    created_at?: Date;
    updated_at?: Date;
  },
) {
  return await database
    .insertInto("coupons")
    .values(values)
    .returningAll()
    .executeTakeFirstOrThrow();
}

/** Redemption counts for one page of the coupon list. */
export async function listCouponRedemptionCounts(
  database: Executor,
  couponIds: string[],
) {
  if (couponIds.length === 0) return [];
  return await database
    .selectFrom("coupon_redemptions")
    .select((eb) => [
      "coupon_id",
      eb.fn.countAll<number>().as("redemption_count"),
    ])
    .where("coupon_id", "in", couponIds)
    .groupBy("coupon_id")
    .execute();
}

/** Whose coupons, and for which course: what every list and count obeys. */
export interface CouponScope {
  courseId?: string;
  /** Only coupons this user created (non-admin callers). */
  createdBy?: string;
}

export interface CouponFilters extends CouponScope {
  /** Contained in, or close to, the code or the description. */
  search?: string;
  status?: CouponStatus;
  discountType?: CouponDiscountType;
}

/** The last coupon of a page: its place in the sort. */
export interface CouponCursor {
  createdAt: Date;
  id: string;
  /** What `discount_high` and `expiring_soon` sort by first. */
  discountValue?: number;
  expiresAt?: Date;
}

function scopedCoupons(database: Executor, scope: CouponScope) {
  let query = database.selectFrom("coupons");
  if (scope.createdBy) {
    query = query.where("created_by", "=", scope.createdBy);
  }
  if (scope.courseId) {
    query = query.where(
      sql<boolean>`(
        restricted_course_ids is null
        or cardinality(restricted_course_ids) = 0
        or ${scope.courseId}::uuid = any(restricted_course_ids)
      )`,
    );
  }
  return query;
}

/**
 * Whether a coupon has this status at `now`; the web's `getCouponStatus`
 * reads it the same way. An inactive coupon is a draft whatever its dates.
 */
function hasCouponStatus(status: CouponStatus, now: Date) {
  const at = sql<Date>`${now}::timestamptz`;
  switch (status) {
    case "draft":
      return sql<boolean>`not is_active`;
    case "scheduled":
      return sql<boolean>`(is_active and starts_at > ${at})`;
    case "expired":
      return sql<boolean>`(
        is_active and starts_at <= ${at} and expires_at < ${at}
      )`;
    case "active":
      return sql<boolean>`(
        is_active and starts_at <= ${at} and expires_at >= ${at}
      )`;
  }
}

function matchingCoupons(
  database: Executor,
  { search, status, discountType, ...scope }: CouponFilters,
  now: Date,
) {
  let query = scopedCoupons(database, scope);
  if (status) query = query.where(hasCouponStatus(status, now));
  if (discountType) query = query.where("discount_type", "=", discountType);
  if (search) {
    // The same way as the students search: the text as typed, or near it.
    const term = `%${escapeLikePattern(search)}%`;
    query = query.where((eb) =>
      eb.or([
        eb("code", "ilike", term),
        eb("description", "ilike", term),
        fuzzyMatchesAny(search, [sql.ref("code"), sql.ref("description")]),
      ]),
    );
  }
  return query;
}

export async function countMatchingCoupons(
  database: Executor,
  filters: CouponFilters,
  now: Date,
): Promise<number> {
  const row = await matchingCoupons(database, filters, now)
    .select(sql<number>`count(*)::int`.as("count"))
    .executeTakeFirst();
  return row?.count ?? 0;
}

export async function listCoupons(
  database: Executor,
  {
    filters,
    now,
    sortBy,
    cursor,
    limit,
  }: {
    filters: CouponFilters;
    now: Date;
    sortBy: CouponSort;
    cursor?: CouponCursor;
    limit: number;
  },
) {
  // Only what the coupon library renders; the full configuration is served
  // by the single-coupon endpoints.
  let query = matchingCoupons(database, filters, now).select([
    "id",
    "code",
    "description",
    "discount_type",
    "discount_value",
    "starts_at",
    "expires_at",
    "global_usage_limit",
    "is_active",
    "created_at",
  ]);

  // Coupons that share a discount or an expiry follow newest first, and the
  // id settles the rest, so every coupon has one place in each sort.
  if (cursor) {
    const place = sql`(${exactCursorTimestamp(
      ["coupons"],
      "created_at",
      cursor.id,
      cursor.createdAt,
    )}, ${cursor.id}::uuid)`;
    if (sortBy === "discount_high") {
      const value = cursor.discountValue;
      query = query.where(
        sql<boolean>`(
          discount_value < ${value}
          or (discount_value = ${value} and (created_at, id) < ${place})
        )`,
      );
    } else if (sortBy === "expiring_soon") {
      const expiresAt = exactCursorTimestamp(
        ["coupons"],
        "expires_at",
        cursor.id,
        cursor.expiresAt!,
      );
      query = query.where(
        sql<boolean>`(
          expires_at > ${expiresAt}
          or (expires_at = ${expiresAt} and (created_at, id) < ${place})
        )`,
      );
    } else {
      query = query.where(
        sortBy === "oldest"
          ? sql<boolean>`(created_at, id) > ${place}`
          : sql<boolean>`(created_at, id) < ${place}`,
      );
    }
  }

  if (sortBy === "discount_high") {
    query = query.orderBy("discount_value", "desc");
  } else if (sortBy === "expiring_soon") {
    query = query.orderBy("expires_at", "asc");
  }
  const direction = sortBy === "oldest" ? "asc" : "desc";
  return await query
    .orderBy("created_at", direction)
    .orderBy("id", direction)
    .limit(limit + 1)
    .execute();
}

export async function updateCoupon(
  database: Executor,
  couponId: string,
  updates: {
    description?: string | null;
    discount_type?: CouponDiscountType;
    discount_value?: number;
    max_discount_amount?: number | null;
    min_order_amount?: number;
    starts_at?: Date;
    expires_at?: Date;
    global_usage_limit?: number | null;
    per_user_limit?: number;
    is_active?: boolean;
    restricted_course_ids?: string[] | null;
    restricted_bundle_ids?: string[] | null;
    updated_at?: Date;
  },
) {
  return await database
    .updateTable("coupons")
    .set({
      ...updates,
      updated_at: new Date(),
    })
    .where("id", "=", couponId)
    .returningAll()
    .executeTakeFirst();
}

export async function deleteCoupon(database: Executor, couponId: string) {
  return await database
    .deleteFrom("coupons")
    .where("id", "=", couponId)
    .executeTakeFirst();
}

export async function getCouponOverallSummary(
  database: Executor,
  scope: CouponScope,
  now: Date,
) {
  const countOf = (status: CouponStatus) =>
    sql<number>`(count(*) filter (where ${hasCouponStatus(status, now)}))::int`;
  const [counts, redemptions] = await Promise.all([
    scopedCoupons(database, scope)
      .select([
        sql<number>`count(*)::int`.as("total_count"),
        countOf("draft").as("inactive_count"),
        countOf("scheduled").as("scheduled_count"),
        countOf("expired").as("expired_count"),
        countOf("active").as("active_count"),
      ])
      .executeTakeFirst(),
    database
      .selectFrom("coupon_redemptions")
      .select([
        sql<number>`count(*)::int`.as("total_redemptions"),
        sql<number>`coalesce(sum(discount_amount), 0)::int`.as(
          "total_discount_given",
        ),
      ])
      .where("coupon_id", "in", scopedCoupons(database, scope).select("id"))
      .executeTakeFirst(),
  ]);

  return {
    totalCount: Number(counts?.total_count ?? 0),
    activeCount: Number(counts?.active_count ?? 0),
    scheduledCount: Number(counts?.scheduled_count ?? 0),
    expiredCount: Number(counts?.expired_count ?? 0),
    inactiveCount: Number(counts?.inactive_count ?? 0),
    totalRedemptions: Number(redemptions?.total_redemptions ?? 0),
    totalDiscountGiven: Number(redemptions?.total_discount_given ?? 0),
  };
}

/** A coupon's own per-course and per-bundle discounts. */
export async function listCouponDiscountRules(
  database: Executor,
  couponId: string,
) {
  return await database
    .selectFrom("coupon_discount_rules")
    .select([
      "target_type",
      "target_id",
      "discount_type",
      "discount_value",
      "max_discount_amount",
    ])
    .where("coupon_id", "=", couponId)
    .orderBy("created_at")
    .orderBy("id")
    .execute();
}

/**
 * Makes `rules` the coupon's whole set: rules not listed are removed. Call
 * inside the transaction that writes the coupon.
 */
export async function replaceCouponDiscountRules(
  database: Executor,
  couponId: string,
  rules: ReadonlyArray<{
    target_type: CouponDiscountRuleTarget;
    target_id: string;
    discount_type: CouponDiscountType;
    discount_value: number;
    max_discount_amount: number | null;
  }>,
) {
  await database
    .deleteFrom("coupon_discount_rules")
    .where("coupon_id", "=", couponId)
    .execute();
  if (rules.length === 0) return;
  const now = new Date();
  await database
    .insertInto("coupon_discount_rules")
    .values(
      rules.map((rule, i) => ({
        id: crypto.randomUUID(),
        coupon_id: couponId,
        ...rule,
        // Kept in the order given.
        created_at: new Date(now.getTime() + i),
        updated_at: now,
      })),
    )
    .execute();
}
