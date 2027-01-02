import { checkoutEmiSchema, emiOfferSchema, orderEmiSchema } from "./emi.ts";
import { z } from "zod";
import { courseThumbnailVariantSchema } from "../course/course.ts";
import {
  learnerOrderRefundSchema,
  outsideRefundSchema,
  refundSchema,
} from "./refund.ts";
import {
  ORDERS_MAX_PAGE_SIZE,
  freeOrderStatsSchema,
  orderFilterFieldsShape,
  orderFilterModeSchema,
} from "./order-filters.ts";

export const bundleStatusSchema = z.enum(["draft", "published", "archived"]);
export type BundleStatus = z.infer<typeof bundleStatusSchema>;

export const bundleItemSchema = z.strictObject({
  id: z.uuid(),
  bundleId: z.uuid(),
  courseId: z.uuid(),
  courseTitle: z.string().optional(),
  courseSlug: z.string().optional(),
  courseThumbnailMediaId: z.uuid().nullable().optional(),
  createdAt: z.string().or(z.date()),
});
export type BundleItem = z.infer<typeof bundleItemSchema>;

export const courseBundleSchema = z.strictObject({
  id: z.uuid(),
  slug: z.string().min(1).max(160),
  title: z.string().min(1).max(255),
  description: z.string().nullable().optional(),
  thumbnailMediaId: z.uuid().nullable().optional(),
  status: bundleStatusSchema,
  price: z.number().int().nonnegative().meta({
    description:
      "Price in major currency units (e.g. rupees), as course prices are",
  }),
  currency: z.string().length(3).default("INR"),
  items: z.array(bundleItemSchema).optional(),
  createdAt: z.string().or(z.date()),
  updatedAt: z.string().or(z.date()),
});
export type CourseBundle = z.infer<typeof courseBundleSchema>;

export const createBundleRequestSchema = z.strictObject({
  slug: z.string().min(1).max(160),
  title: z.string().min(1).max(255),
  description: z.string().max(2000).optional(),
  thumbnailMediaId: z.uuid().optional(),
  status: bundleStatusSchema.default("draft"),
  price: z.number().int().nonnegative(),
  currency: z.string().length(3).default("INR"),
  courseIds: z.array(z.uuid()).min(1),
});
export type CreateBundleRequest = z.infer<typeof createBundleRequestSchema>;

export const updateBundleRequestSchema = z.strictObject({
  slug: z.string().min(1).max(160).optional(),
  title: z.string().min(1).max(255).optional(),
  description: z.string().max(2000).nullable().optional(),
  thumbnailMediaId: z.uuid().nullable().optional(),
  status: bundleStatusSchema.optional(),
  price: z.number().int().nonnegative().optional(),
  currency: z.string().length(3).optional(),
  courseIds: z.array(z.uuid()).optional(),
});
export type UpdateBundleRequest = z.infer<typeof updateBundleRequestSchema>;

export const orderItemTypeSchema = z.enum([
  "course",
  "bundle",
  "quiz",
  "workshop",
]);
export type OrderItemType = z.infer<typeof orderItemTypeSchema>;

/** Lowest voluntary contribution, in major currency units (e.g. ₹1). */
export const MIN_VOLUNTARY_AMOUNT = 1;
/** Highest voluntary contribution, in major currency units (e.g. ₹5,00,000). */
export const MAX_VOLUNTARY_AMOUNT = 500_000;

/**
 * Most items one checkout, preview or coupon check may name. Each entry is
 * looked up and priced, and these endpoints are open to visitors.
 */
export const MAX_CHECKOUT_ITEMS = 50;

export const cartItemInputSchema = z
  .strictObject({
    itemType: orderItemTypeSchema,
    courseId: z.uuid().optional(),
    bundleId: z.uuid().optional(),
    quizPricingId: z.uuid().optional(),
    workshopId: z.uuid().optional(),
    customAmount: z
      .number()
      .int()
      .min(MIN_VOLUNTARY_AMOUNT, { message: "Minimum voluntary amount is 1" })
      .max(MAX_VOLUNTARY_AMOUNT, {
        message: "Maximum voluntary amount is 500000",
      })
      .optional(),
  })
  .refine(
    (data) =>
      (data.itemType === "course" &&
        !!data.courseId &&
        !data.bundleId &&
        !data.quizPricingId &&
        !data.workshopId) ||
      (data.itemType === "bundle" &&
        !!data.bundleId &&
        !data.courseId &&
        !data.quizPricingId &&
        !data.workshopId) ||
      (data.itemType === "quiz" &&
        !!data.quizPricingId &&
        !data.courseId &&
        !data.bundleId &&
        !data.workshopId) ||
      (data.itemType === "workshop" &&
        !!data.workshopId &&
        !data.courseId &&
        !data.bundleId &&
        !data.quizPricingId),
    {
      message:
        "Either courseId, bundleId, quizPricingId, or workshopId must be provided matching itemType",
    },
  )
  .refine(
    (data) => data.itemType === "course" || data.customAmount === undefined,
    { message: "Custom amount is only supported on course items" },
  );
export type CartItemInput = z.infer<typeof cartItemInputSchema>;

export const cartItemSchema = z.strictObject({
  id: z.uuid(),
  cartId: z.uuid(),
  itemType: orderItemTypeSchema,
  courseId: z.uuid().nullable().optional(),
  bundleId: z.uuid().nullable().optional(),
  title: z.string(),
  slug: z.string(),
  thumbnailMediaId: z.uuid().nullable().optional(),
  unitPrice: z.number().int().nonnegative(),
  currency: z.string().length(3),
  createdAt: z.string().or(z.date()),
});
export type CartItem = z.infer<typeof cartItemSchema>;

export const cartResponseSchema = z.strictObject({
  id: z.uuid(),
  userId: z.uuid(),
  items: z.array(cartItemSchema),
  itemCount: z.number().int().nonnegative(),
  subtotalAmount: z.number().int().nonnegative(),
  currency: z.string().length(3),
  updatedAt: z.string().or(z.date()),
});
export type CartResponse = z.infer<typeof cartResponseSchema>;

export const couponDiscountTypeSchema = z.enum(["percentage", "fixed"]);
export type CouponDiscountType = z.infer<typeof couponDiscountTypeSchema>;

/**
 * A course's or bundle's own discount under a coupon. The coupon's own
 * discount is the default for every other item it applies to; a rule's
 * target must be one the coupon applies to.
 */
export const couponDiscountRuleSchema = z
  .strictObject({
    targetType: z.enum(["course", "bundle"]),
    targetId: z.uuid(),
    discountType: couponDiscountTypeSchema,
    discountValue: z.number().int().positive(),
    maxDiscountAmount: z.number().int().positive().nullable().default(null),
  })
  .refine(
    (rule) => rule.discountType !== "percentage" || rule.discountValue <= 100,
    {
      message: "Percentage discount cannot exceed 100%.",
      path: ["discountValue"],
    },
  );
export type CouponDiscountRule = z.infer<typeof couponDiscountRuleSchema>;

/** At most one rule per course or bundle; 200 is far above any real coupon. */
export const couponDiscountRulesSchema = z
  .array(couponDiscountRuleSchema)
  .max(200)
  .refine(
    (rules) =>
      new Set(rules.map((r) => `${r.targetType}:${r.targetId}`)).size ===
      rules.length,
    { message: "A course or bundle can have only one discount per coupon." },
  );

export const couponSchema = z.strictObject({
  id: z.uuid(),
  code: z.string().min(1).max(50).toUpperCase(),
  description: z.string().nullable().optional(),
  discountType: couponDiscountTypeSchema,
  discountValue: z.number().int().positive(),
  maxDiscountAmount: z.number().int().positive().nullable().optional(),
  minOrderAmount: z.number().int().nonnegative().default(0),
  startsAt: z.string().or(z.date()),
  expiresAt: z.string().or(z.date()),
  globalUsageLimit: z.number().int().positive().nullable().optional(),
  perUserLimit: z.number().int().positive().default(1),
  isActive: z.boolean().default(true),
  restrictedCourseIds: z.array(z.uuid()).nullable().optional(),
  restrictedBundleIds: z.array(z.uuid()).nullable().optional(),
  /** Own discounts for some courses or bundles; empty when there are none. */
  discountRules: z.array(couponDiscountRuleSchema).default([]),
  /** How often it was used. Sent when one coupon is read, not after a save. */
  redemptionCount: z.number().int().nonnegative().optional(),
});
export type Coupon = z.infer<typeof couponSchema>;

/**
 * Lean representation used by the paginated coupon list. The full
 * configuration (limits per user, course restrictions, order minimums) is
 * only served by the single-coupon endpoints.
 */
export const couponListItemSchema = z.strictObject({
  id: z.uuid(),
  code: z.string().min(1).max(50).toUpperCase(),
  description: z.string().nullable().optional(),
  discountType: couponDiscountTypeSchema,
  discountValue: z.number().int().positive(),
  startsAt: z.string().or(z.date()),
  expiresAt: z.string().or(z.date()),
  globalUsageLimit: z.number().int().positive().nullable().optional(),
  isActive: z.boolean().default(true),
  redemptionCount: z.number().int().nonnegative().default(0),
  createdAt: z.string().or(z.date()),
  /**
   * The highest percentage it takes off any course, when courses have
   * different rates: "Up to 55% off". Null when it gives every course the
   * same, which `discountType` and `discountValue` then say.
   */
  upToPercent: z.number().int().positive().nullable().optional(),
});
export type CouponListItem = z.infer<typeof couponListItemSchema>;

/**
 * "draft" is a coupon switched off, whatever its dates; the others are
 * switched on and before, inside or past their dates.
 */
export const couponStatusSchema = z.enum([
  "active",
  "scheduled",
  "expired",
  "draft",
]);
export type CouponStatus = z.infer<typeof couponStatusSchema>;

export const couponSortSchema = z.enum([
  "newest",
  "oldest",
  "discount_high",
  "expiring_soon",
]);
export type CouponSort = z.infer<typeof couponSortSchema>;

/** An active coupon that ends within this many days is "ending soon". */
export const COUPON_ENDING_SOON_DAYS = 14;

/** Several values of a filter in one query field, separated by commas. */
const commaList = <Item extends z.ZodType<string, string>>(item: Item) =>
  z
    .string()
    .max(200)
    .transform((value) =>
      value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    )
    .pipe(z.array(item).min(1));

export const listCouponsQuerySchema = z.object({
  courseId: z.uuid().optional(),
  /** Looks in the code and the description. */
  search: z.string().trim().max(200).optional(),
  status: couponStatusSchema.optional(),
  /** Coupons with any of these statuses, or with none of them (exclude). */
  statuses: commaList(couponStatusSchema).optional(),
  statusMode: orderFilterModeSchema.optional(),
  discountType: couponDiscountTypeSchema.optional(),
  /** Coupons of any of these types, or of none of them (exclude). */
  discountTypes: commaList(couponDiscountTypeSchema).optional(),
  discountTypeMode: orderFilterModeSchema.optional(),
  /** Newest first when left out. */
  sortBy: couponSortSchema.optional(),
  /** The sort turned round, from its last coupon to its first. */
  reverse: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ListCouponsQuery = z.infer<typeof listCouponsQuerySchema>;
/** What a client sends (lists still joined, defaults not applied). */
export type ListCouponsQueryInput = z.input<typeof listCouponsQuerySchema>;

export const couponSummarySchema = z.object({
  totalCount: z.number().int().nonnegative(),
  activeCount: z.number().int().nonnegative(),
  scheduledCount: z.number().int().nonnegative(),
  expiredCount: z.number().int().nonnegative(),
  inactiveCount: z.number().int().nonnegative(),
  /** Active coupons that end within `COUPON_ENDING_SOON_DAYS`. */
  endingSoonCount: z.number().int().nonnegative(),
  totalRedemptions: z.number().int().nonnegative(),
  /** Minor units. Admins only: left out for every other team member. */
  totalDiscountGiven: z.number().int().nonnegative().optional(),
});
export type CouponSummary = z.infer<typeof couponSummarySchema>;

export const couponListResponseSchema = z.object({
  items: z.array(couponListItemSchema),
  nextCursor: z.string().nullable(),
  /**
   * How many coupons match the search and filters. Sent with the first page
   * only (no cursor).
   */
  matchingCount: z.number().int().nonnegative().optional(),
  /**
   * The whole library, whatever is searched or filtered. Sent with the
   * first page only (no cursor).
   */
  summary: couponSummarySchema.optional(),
});
export type CouponListResponse = z.infer<typeof couponListResponseSchema>;

export const createCouponRequestSchema = z.strictObject({
  code: z.string().min(1).max(50).toUpperCase(),
  description: z.string().max(500).optional(),
  discountType: couponDiscountTypeSchema,
  discountValue: z.number().int().positive(),
  maxDiscountAmount: z.number().int().positive().optional(),
  minOrderAmount: z.number().int().nonnegative().default(0),
  startsAt: z.string().datetime().or(z.date()),
  expiresAt: z.string().datetime().or(z.date()),
  globalUsageLimit: z.number().int().positive().optional(),
  perUserLimit: z.number().int().positive().default(1),
  isActive: z.boolean().default(true),
  restrictedCourseIds: z.array(z.uuid()).optional(),
  restrictedBundleIds: z.array(z.uuid()).optional(),
  discountRules: couponDiscountRulesSchema.optional(),
});
export type CreateCouponRequest = z.infer<typeof createCouponRequestSchema>;

export const updateCouponRequestSchema = z.strictObject({
  description: z.string().max(500).optional(),
  discountType: couponDiscountTypeSchema.optional(),
  discountValue: z.number().int().positive().optional(),
  maxDiscountAmount: z.number().int().positive().nullable().optional(),
  minOrderAmount: z.number().int().nonnegative().optional(),
  startsAt: z.string().datetime().or(z.date()).optional(),
  expiresAt: z.string().datetime().or(z.date()).optional(),
  globalUsageLimit: z.number().int().positive().nullable().optional(),
  perUserLimit: z.number().int().positive().optional(),
  isActive: z.boolean().optional(),
  restrictedCourseIds: z.array(z.uuid()).nullable().optional(),
  restrictedBundleIds: z.array(z.uuid()).nullable().optional(),
  /** Replaces the whole set; left out, the rules stay as they are. */
  discountRules: couponDiscountRulesSchema.optional(),
});
export type UpdateCouponRequest = z.infer<typeof updateCouponRequestSchema>;

export const validateCouponRequestSchema = z.strictObject({
  code: z.string().min(1).max(50).toUpperCase(),
  items: z.array(cartItemInputSchema).min(1).max(MAX_CHECKOUT_ITEMS),
});
export type ValidateCouponRequest = z.infer<typeof validateCouponRequestSchema>;

export const couponValidationResultSchema = z.strictObject({
  valid: z.boolean(),
  code: z.string(),
  discountType: couponDiscountTypeSchema.optional(),
  discountValue: z.number().int().optional(),
  discountAmount: z.number().int().nonnegative().default(0),
  message: z.string().optional(),
});
export type CouponValidationResult = z.infer<
  typeof couponValidationResultSchema
>;

export const couponRedemptionSchema = z.strictObject({
  id: z.uuid(),
  couponId: z.uuid(),
  userId: z.uuid(),
  orderId: z.uuid(),
  discountAmount: z.number().int().nonnegative(),
  createdAt: z.string().or(z.date()),
});
export type CouponRedemption = z.infer<typeof couponRedemptionSchema>;

export const orderStatusSchema = z.enum([
  "pending",
  "payment_processing",
  "paid",
  "payment_failed",
  "cancelled",
  "expired",
  "partially_refunded",
  "refunded",
]);
export type OrderStatus = z.infer<typeof orderStatusSchema>;

export const pricingItemCalculationSchema = z.strictObject({
  itemType: orderItemTypeSchema,
  itemId: z.uuid(),
  title: z.string(),
  unitPrice: z.number().int().nonnegative(),
  discountAmount: z.number().int().nonnegative().default(0),
  taxAmount: z.number().int().nonnegative().default(0),
  finalAmount: z.number().int().nonnegative(),
});
export type PricingItemCalculation = z.infer<
  typeof pricingItemCalculationSchema
>;

/**
 * What comes off a course's price because the buyer already paid for part
 * of it (an unlisted course that opens some of its sections): `amount` in
 * major units, `from` the titles of those parts.
 */
export const upgradeCreditSchema = z.strictObject({
  amount: z.number().int().nonnegative(),
  from: z.array(z.string()),
});
export type UpgradeCredit = z.infer<typeof upgradeCreditSchema>;

/**
 * The unit of a price calculation's amounts. List prices are whole rupees,
 * so a calculation is in major units, except one for a course bought at its
 * price for buyers outside India, which is kept in cents (minor units) as
 * that price is (see `internationalCoursePriceSchema`).
 */
export const pricingAmountUnitSchema = z.enum(["major", "minor"]);
export type PricingAmountUnit = z.infer<typeof pricingAmountUnitSchema>;

export const pricingCalculationSchema = z.strictObject({
  /** The unit of every amount below. */
  amountUnit: pricingAmountUnitSchema.default("major"),
  subtotalAmount: z.number().int().nonnegative(),
  discountAmount: z.number().int().nonnegative().default(0),
  taxAmount: z.number().int().nonnegative().default(0),
  totalAmount: z.number().int().nonnegative(),
  /**
   * Set when the discounts would have left less than the smallest card
   * payment: `totalAmount` was raised to this amount (`minimumCardPayment`).
   */
  minimumCharge: z.number().int().positive().optional(),
  currency: z.string().length(3).default("INR"),
  couponCode: z.string().optional(),
  couponId: z.uuid().optional(),
  items: z.array(pricingItemCalculationSchema),
  /** Part of `discountAmount`: see `upgradeCreditSchema`. */
  upgradeCredit: upgradeCreditSchema.optional(),
});
export type PricingCalculation = z.infer<typeof pricingCalculationSchema>;

export const orderScopeTypeSchema = z.enum(["user", "academy"]);
export type OrderScopeType = z.infer<typeof orderScopeTypeSchema>;

export const orderScopeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user"), id: z.string().uuid() }),
  z.object({ type: z.literal("academy"), id: z.string().uuid() }),
]);
export type OrderScope = z.infer<typeof orderScopeSchema>;

export const orderSortOrderSchema = z.enum(["asc", "desc"]);
export type OrderSortOrder = z.infer<typeof orderSortOrderSchema>;

export const orderViewSchema = z.enum(["admin", "student"]);
export type OrderView = z.infer<typeof orderViewSchema>;

// UTC ISO-8601 with up to microsecond precision, matching what the API emits
// (Postgres `timestamptz` keeps microseconds). The value is bound into SQL and
// cast with `::timestamptz`, so anything Postgres would reject has to be
// refused here to surface as a 400 rather than a database error.
const orderCursorTimestampPattern =
  /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;

export const orderCursorPayloadSchema = z.object({
  id: z.string().uuid(),
  createdAt: z.string().regex(orderCursorTimestampPattern),
  sortOrder: orderSortOrderSchema,
});
export type OrderCursorPayload = z.infer<typeof orderCursorPayloadSchema>;

function toBase64Url(str: string): string {
  const g = globalThis as unknown as {
    Buffer?: {
      from: (s: string, enc: string) => { toString: (enc: string) => string };
    };
  };
  if (typeof g.Buffer !== "undefined") {
    return g.Buffer.from(str, "utf-8").toString("base64url");
  }
  return btoa(unescape(encodeURIComponent(str)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(str: string): string {
  const g = globalThis as unknown as {
    Buffer?: {
      from: (s: string, enc: string) => { toString: (enc: string) => string };
    };
  };
  if (typeof g.Buffer !== "undefined") {
    return g.Buffer.from(str, "base64url").toString("utf-8");
  }
  let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4) {
    base64 += "=";
  }
  return decodeURIComponent(escape(atob(base64)));
}

export function encodeOrderCursor(payload: OrderCursorPayload): string {
  return toBase64Url(JSON.stringify(payload));
}

export function decodeOrderCursor(
  cursor: string,
  expectedSortOrder: OrderSortOrder = "desc",
): OrderCursorPayload {
  try {
    const raw = fromBase64Url(cursor);
    const parsed = JSON.parse(raw);
    const result = orderCursorPayloadSchema.safeParse(parsed);
    if (!result.success) {
      throw new Error("Invalid cursor format");
    }
    if (result.data.sortOrder !== expectedSortOrder) {
      throw new Error("Cursor sort specification does not match request");
    }
    // JS rolls impossible dates over (2026-02-30 -> 2026-03-02) where Postgres
    // errors, so require the parsed value to round-trip to the same instant.
    const createdAtDate = new Date(result.data.createdAt);
    if (
      Number.isNaN(createdAtDate.getTime()) ||
      createdAtDate.toISOString().slice(0, 19) !==
        result.data.createdAt.slice(0, 19)
    ) {
      throw new Error("Invalid cursor timestamp");
    }
    return result.data;
  } catch (err: unknown) {
    throw new Error(err instanceof Error ? err.message : "Invalid cursor");
  }
}

export const orderStudentInfoSchema = z.strictObject({
  id: z.string().uuid(),
  name: z.string(),
  displayName: z.string().optional(),
  email: z.string().nullable().optional(),
  username: z.string(),
});
export type OrderStudentInfo = z.infer<typeof orderStudentInfoSchema>;

// Deliberately not strict: `payments.payment_method` is untyped jsonb written
// by several paths (gateway webhooks, manual grants, free checkout) and can
// carry keys we don't want to expose. A plain object strips anything not
// listed here, and an unexpected extra key can't fail serialization of a
// whole list response.
export const orderPaymentMethodSchema = z.object({
  method: z.string(),
  bank: z.string().nullable().optional(),
  wallet: z.string().nullable().optional(),
  vpa: z.string().nullable().optional(),
  cardLast4: z.string().nullable().optional(),
  cardNetwork: z.string().nullable().optional(),
  transactionReference: z.string().nullable().optional(),
});
export type OrderPaymentMethod = z.infer<typeof orderPaymentMethodSchema>;

export const orderPaymentSummarySchema = z.strictObject({
  provider: z.string(),
  method: z.string(),
  detail: z.string().nullable().optional(),
});
export type OrderPaymentSummary = z.infer<typeof orderPaymentSummarySchema>;

export const orderAdminDetailsSchema = z.strictObject({
  student: orderStudentInfoSchema,
  coupon: z
    .strictObject({
      id: z.string().uuid(),
      code: z.string(),
      discountType: couponDiscountTypeSchema,
      discountValue: z.number(),
    })
    .nullable()
    .optional(),
  refunds: z.array(refundSchema).optional(),
  payment: z
    .strictObject({
      id: z.string().uuid(),
      gatewayProvider: z.string(),
      gatewayOrderId: z.string(),
      gatewayPaymentId: z.string().nullable().optional(),
      amount: z.number(),
      currency: z.string(),
      status: z.string(),
      paymentMethod: orderPaymentMethodSchema.nullable().optional(),
    })
    .nullable()
    .optional(),
});
export type OrderAdminDetails = z.infer<typeof orderAdminDetailsSchema>;

/**
 * Money on an order response is in MINOR units (paise): order and item
 * amounts, payments, refunds and afterCommissionAmount alike. List prices,
 * coupon configuration and the checkout preview stay in major units. See
 * ./money.ts — format with `formatMoney`, never divide by 100 by hand.
 */
export const purchaseItemSnapshotSchema = z.strictObject({
  id: z.uuid(),
  purchaseId: z.uuid().optional(),
  orderId: z.uuid().optional(),
  itemType: orderItemTypeSchema,
  offeringId: z.uuid().nullable().optional(),
  courseId: z.uuid().nullable().optional(),
  bundleId: z.uuid().nullable().optional(),
  quizPricingId: z.uuid().nullable().optional(),
  workshopId: z.uuid().nullable().optional(),
  titleSnapshot: z.string(),
  unitPrice: z.number().int().nonnegative(),
  discountAmount: z.number().int().nonnegative().default(0),
  taxAmount: z.number().int().nonnegative().default(0),
  finalAmount: z.number().int().nonnegative(),
  createdAt: z.string().or(z.date()),
});
export type PurchaseItemSnapshot = z.infer<typeof purchaseItemSnapshotSchema>;
export const orderItemSnapshotSchema = purchaseItemSnapshotSchema;
export type OrderItemSnapshot = PurchaseItemSnapshot;

export const purchaseStatusSchema = orderStatusSchema;
export type PurchaseStatus = OrderStatus;

/** All amounts in minor units — see the note on purchaseItemSnapshotSchema. */
export const purchaseSchema = z.strictObject({
  id: z.uuid(),
  purchaseNumber: z.string().optional(),
  orderNumber: z.string(),
  userId: z.uuid(),
  status: purchaseStatusSchema,
  currency: z.string().length(3),
  subtotalAmount: z.number().int().nonnegative(),
  discountAmount: z.number().int().nonnegative().default(0),
  taxAmount: z.number().int().nonnegative().default(0),
  totalAmount: z.number().int().nonnegative(),
  /** Creator earnings after platform/PG commission (paise). Null when unknown. */
  afterCommissionAmount: z.number().int().nonnegative().nullable().optional(),
  couponId: z.uuid().nullable().optional(),
  idempotencyKey: z.string().nullable().optional(),
  paymentSummary: orderPaymentSummarySchema.nullable().optional(),
  items: z.array(purchaseItemSnapshotSchema).optional(),
  expiresAt: z.string().or(z.date()),
  paidAt: z.string().or(z.date()).nullable().optional(),
  createdAt: z.string().or(z.date()),
  updatedAt: z.string().or(z.date()),
  admin: orderAdminDetailsSchema.optional(),
});
export type Purchase = z.infer<typeof purchaseSchema>;
// `purchaseSchema` / `orderSchema` (and the item, student and admin-details
// schemas above) are no longer returned by any route: order responses use the
// audience-specific schemas below. They stay exported for external importers.
export const orderSchema = purchaseSchema;
export type Order = Purchase;

/** What a list row shows of a purchased item. */
export const orderItemSummarySchema = z.strictObject({
  titleSnapshot: z.string(),
  courseId: z.uuid().nullable(),
  /**
   * The course a learner opens for this item, when it is not `courseId`:
   * an unlisted course (one that unlocks part of another) opens the course
   * it unlocks. Absent otherwise.
   */
  opensCourseId: z.uuid().optional(),
  /**
   * How the item is named to people when not by `titleSnapshot`, which
   * stays the record of the sale. Part of a course sold on its own (a
   * partial access) is named by the course it opens and how much of it;
   * that course bought whole afterwards, by the course as an upgrade.
   * Absent for every other item.
   */
  display: z
    .discriminatedUnion("kind", [
      z.strictObject({
        kind: z.literal("partial_access"),
        courseTitle: z.string(),
        openSections: z.number().int().nonnegative(),
        totalSections: z.number().int().nonnegative(),
      }),
      z.strictObject({
        kind: z.literal("upgrade"),
        courseTitle: z.string(),
      }),
    ])
    .optional(),
  /**
   * The course's picture, with smaller copies for small places: of the
   * course it opens, for part of a course. Sent with a learner's own
   * orders (purchase history); absent where the course has no picture.
   */
  thumbnail: z
    .strictObject({
      url: z.string(),
      srcSet: z.array(courseThumbnailVariantSchema),
    })
    .optional(),
});
export type OrderItemSummary = z.infer<typeof orderItemSummarySchema>;

/**
 * A learner's own order, as purchase history renders it. Amounts are in minor
 * units. Nothing about the seller's side of the sale (earnings, coupon and
 * gateway identifiers) belongs here.
 */
export const learnerOrderSchema = z.strictObject({
  id: z.uuid(),
  orderNumber: z.string(),
  /** Issued when the order is paid; null for an order never paid. */
  invoiceNumber: z.string().nullable(),
  status: orderStatusSchema,
  currency: z.string().length(3),
  subtotalAmount: z.number().int().nonnegative(),
  taxAmount: z.number().int().nonnegative(),
  totalAmount: z.number().int().nonnegative(),
  paymentSummary: orderPaymentSummarySchema.nullable(),
  items: z.array(orderItemSummarySchema),
  createdAt: z.string().or(z.date()),
  /** What has been refunded of it so far. Absent from older servers. */
  refundedAmount: z.number().int().nonnegative().optional(),
  /** Set on an order that paid EMIs. */
  emi: orderEmiSchema.optional(),
  /** The refund option, on a paid purchase with something to return. */
  refund: learnerOrderRefundSchema.optional(),
});
export type LearnerOrder = z.infer<typeof learnerOrderSchema>;

/**
 * An order as the academy's orders screen renders it (`view=admin`, requires
 * `billing.read`). Amounts are in minor units.
 */
export const adminOrderSchema = z.strictObject({
  id: z.uuid(),
  orderNumber: z.string(),
  /** Issued when the order is paid; null for an order never paid. */
  invoiceNumber: z.string().nullable(),
  status: orderStatusSchema,
  currency: z.string().length(3),
  /** ISO 3166-1 alpha-2 country code from checkout; null when unknown. */
  country: z.string().length(2).nullable().optional(),
  subtotalAmount: z.number().int().nonnegative(),
  discountAmount: z.number().int().nonnegative(),
  taxAmount: z.number().int().nonnegative(),
  totalAmount: z.number().int().nonnegative(),
  /** What has been refunded of it so far. Absent from older servers. */
  refundedAmount: z.number().int().nonnegative().optional(),
  /** Set on an order that pays EMIs. */
  emi: orderEmiSchema.optional(),
  /** Creator earnings after platform/PG commission (paise). Null when unknown. */
  afterCommissionAmount: z.number().int().nonnegative().nullable(),
  /**
   * For a sale in another currency: what it counts for in revenue, in the
   * currency it settles in. `estimated` until the gateway has paid it out.
   * Null when the order counts as it is, or the figure is not known yet.
   */
  settlement: z
    .strictObject({
      amount: z.number().int().nonnegative(),
      currency: z.string().length(3),
      estimated: z.boolean(),
    })
    .nullable()
    .optional(),
  items: z.array(orderItemSummarySchema),
  paidAt: z.string().or(z.date()).nullable(),
  createdAt: z.string().or(z.date()),
  admin: z.strictObject({
    student: z.strictObject({
      name: z.string(),
      displayName: z.string(),
      email: z.string().nullable(),
      username: z.string(),
      avatarUrl: z.string().nullable(),
    }),
    coupon: z.strictObject({ code: z.string() }).nullable(),
    payment: z
      .strictObject({
        gatewayProvider: z.string(),
        gatewayPaymentId: z.string().nullable(),
        paymentMethod: z
          .strictObject({
            method: z.string(),
            vpa: z.string().nullable(),
          })
          .nullable(),
        /** What the gateway said when the payment failed; null otherwise. */
        failureReason: z.string().nullable().optional(),
      })
      .nullable(),
    /**
     * A refund of this order was accepted by the payment provider but has
     * not completed yet (Dodo Payments completes them later). Until it
     * completes or fails, the order is not offered for another refund.
     * Absent from older servers.
     */
    refundWaiting: z.boolean().optional(),
  }),
});
export type AdminOrder = z.infer<typeof adminOrderSchema>;

/** `GET /orders/:orderId` — admin shape with `view=admin`, learner shape otherwise. */
export const orderResponseSchema = z.union([
  adminOrderSchema,
  learnerOrderSchema,
]);
export type OrderResponse = z.infer<typeof orderResponseSchema>;

export const checkoutPreviewRequestSchema = z.strictObject({
  items: z.array(cartItemInputSchema).min(1).max(MAX_CHECKOUT_ITEMS),
  couponCode: z.string().max(50).toUpperCase().optional(),
});
export type CheckoutPreviewRequest = z.infer<
  typeof checkoutPreviewRequestSchema
>;

/**
 * What the checkout UI needs from a preview, in major units unless
 * `amountUnit` says minor (a course at its price for buyers outside India).
 * The full `PricingCalculation` (per-item breakdown, coupon id) stays
 * server-side.
 */
export const checkoutPreviewResponseSchema = z.strictObject({
  pricing: z.strictObject({
    /** The unit of the amounts here. Absent from older servers: major. */
    amountUnit: pricingAmountUnitSchema.optional(),
    /** The items' prices before anything comes off. */
    subtotalAmount: z.number().int().nonnegative().optional(),
    discountAmount: z.number().int().nonnegative(),
    totalAmount: z.number().int().nonnegative(),
    /** Set when `totalAmount` was raised to the smallest card payment. */
    minimumCharge: z.number().int().positive().optional(),
    currency: z.string().length(3),
    /**
     * What already paid parts of a course take off its price (included in
     * `discountAmount`), when the buyer is upgrading to the whole course.
     */
    upgradeCredit: upgradeCreditSchema.optional(),
  }),
  couponValidation: z
    .strictObject({
      valid: z.boolean(),
      discountType: couponDiscountTypeSchema.optional(),
      discountValue: z.number().int().optional(),
      message: z.string().optional(),
    })
    .optional(),
  /** One course only: its EMIs at this price, when EMI is offered. */
  emi: emiOfferSchema.optional(),
});
export type CheckoutPreviewResponse = z.infer<
  typeof checkoutPreviewResponseSchema
>;

export const createCheckoutOrderRequestSchema = z.strictObject({
  items: z.array(cartItemInputSchema).min(1).max(MAX_CHECKOUT_ITEMS),
  couponCode: z.string().max(50).toUpperCase().optional(),
  idempotencyKey: z.string().max(255).optional(),
  /** Pay this course by EMI (one course, no amount of the buyer's own). */
  emi: checkoutEmiSchema.optional(),
});
export type CreateCheckoutOrderRequest = z.infer<
  typeof createCheckoutOrderRequestSchema
>;
export const createPurchaseRequestSchema = createCheckoutOrderRequestSchema;
export type CreatePurchaseRequest = CreateCheckoutOrderRequest;

/** Invoice amounts are in minor units, like the order they describe. */
export const invoiceItemSchema = z.strictObject({
  title: z.string(),
  quantity: z.number().int().positive(),
  /** The item's GST rate in percent; 0 when no GST was charged. */
  taxRatePercent: z.number().nonnegative(),
  unitPrice: z.number().int().nonnegative(),
  discountAmount: z.number().int().nonnegative(),
  finalAmount: z.number().int().nonnegative(),
});
export type InvoiceItem = z.infer<typeof invoiceItemSchema>;

/**
 * A paid order's invoice. The seller's details are the ones set on the
 * Platform page's Invoice tab; a detail left empty there is null here.
 */
export const invoiceSchema = z.strictObject({
  /** "<prefix>/<year>/<running number>", issued when the order was paid. */
  invoiceNumber: z.string(),
  orderNumber: z.string(),
  purchaseId: z.uuid(),
  buyer: z.strictObject({
    userId: z.uuid(),
    name: z.string(),
    email: z.string().nullable().optional(),
    phone: z.string().nullable().optional(),
  }),
  seller: z.strictObject({
    /** The company name from the Invoice tab, else the academy's name. */
    name: z.string(),
    logoUrl: z.string().nullable().optional(),
    customDomain: z.string().nullable().optional(),
    address: z.string().nullable().optional(),
    gstin: z.string().nullable().optional(),
    email: z.string().nullable().optional(),
    phone: z.string().nullable().optional(),
  }),
  currency: z.string().length(3),
  subtotalAmount: z.number().int().nonnegative(),
  discountAmount: z.number().int().nonnegative(),
  taxAmount: z.number().int().nonnegative(),
  totalAmount: z.number().int().nonnegative(),
  /** The total written out, e.g. "Seven Hundred Ninety Nine INR Only". */
  totalInWords: z.string(),
  paymentReference: z.string(),
  items: z.array(invoiceItemSchema),
  paidAt: z.string().or(z.date()).nullable().optional(),
  createdAt: z.string().or(z.date()),
});
export type Invoice = z.infer<typeof invoiceSchema>;

export const ordersListQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(ORDERS_MAX_PAGE_SIZE).default(20),
  search: z.string().max(100).optional(),
  courseId: z.string().uuid().optional(),
  couponId: z.string().uuid().optional(),
  status: orderStatusSchema.optional(),
  /**
   * Several statuses at once, separated by commas
   * ("payment_failed,expired,cancelled"): an order with any of them is
   * listed. One label on a screen often covers more than one status.
   */
  statuses: z
    .string()
    .max(200)
    .transform((value) =>
      value
        .split(",")
        .map((status) => status.trim())
        .filter(Boolean),
    )
    .pipe(z.array(orderStatusSchema).min(1))
    .optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  sortOrder: orderSortOrderSchema.default("desc"),
  view: orderViewSchema.optional(),
  // The Orders screen's filters (admin view). See order-filters.ts.
  ...orderFilterFieldsShape,
  /**
   * 1-based page number. When sent, the list is paged by number instead of
   * by cursor (`cursor` is ignored) and the response carries `total`.
   */
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  /**
   * Optional progressive window (only with `page`): when a page holds more
   * than `ORDERS_COLLAPSE_THRESHOLD` rows, return only the first `windowHead`
   * and last `windowTail` rows plus `window` counts.
   */
  windowHead: z.coerce
    .number()
    .int()
    .min(1)
    .max(ORDERS_MAX_PAGE_SIZE)
    .optional(),
  windowTail: z.coerce
    .number()
    .int()
    .min(1)
    .max(ORDERS_MAX_PAGE_SIZE)
    .optional(),
  /**
   * Optional 0-based slice within `page` (only with `page`): return rows
   * starting `sliceOffset` into the page up to `sliceLimit` rows.
   */
  sliceOffset: z.coerce
    .number()
    .int()
    .min(0)
    .max(ORDERS_MAX_PAGE_SIZE - 1)
    .optional(),
  sliceLimit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ORDERS_MAX_PAGE_SIZE)
    .optional(),
});
export type OrdersListQueryInput = z.input<typeof ordersListQuerySchema>;
export type OrdersListQueryOutput = z.output<typeof ordersListQuerySchema>;
// The validated query (defaults applied, dates coerced) is what handlers
// receive; `OrdersListQueryInput` is what a client may send.
export type OrdersListQuery = OrdersListQueryOutput;

export const learnerOrdersListResponseSchema = z.strictObject({
  orders: z.array(learnerOrderSchema),
  nextCursor: z.string().nullable(),
});
export type LearnerOrdersListResponse = z.infer<
  typeof learnerOrdersListResponseSchema
>;

export const adminOrdersListResponseSchema = z.strictObject({
  orders: z.array(adminOrderSchema),
  nextCursor: z.string().nullable(),
  /** Every order matching the filters; sent when paged by number. */
  total: z.number().int().nonnegative().optional(),
  /** Present when a large page was collapsed to top and bottom rows on the server. */
  window: z
    .strictObject({
      headCount: z.number().int().nonnegative(),
      tailCount: z.number().int().nonnegative(),
    })
    .optional(),
});
export type AdminOrdersListResponse = z.infer<
  typeof adminOrdersListResponseSchema
>;

/** `GET /orders` — admin page with `view=admin`, learner page otherwise. */
export const ordersListResponseSchema = z.union([
  adminOrdersListResponseSchema,
  learnerOrdersListResponseSchema,
]);
export type OrdersListResponse = z.infer<typeof ordersListResponseSchema>;

export const orderStatsQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  courseId: z.string().uuid().optional(),
  couponId: z.string().uuid().optional(),
  status: orderStatusSchema.optional(),
  /** Several statuses, separated by commas (as on the orders list). */
  statuses: ordersListQuerySchema.shape.statuses,
  search: z.string().max(100).optional(),
  ...orderFilterFieldsShape,
  // ISO 4217 code. Amounts in different currencies can't be summed, so the
  // figures always describe one currency; omit to get the one with the most
  // orders (the response's `currency` says which one that was).
  currency: z.string().length(3).optional(),
});
export type OrderStatsQuery = z.infer<typeof orderStatsQuerySchema>;
/** What a client may send (defaults not yet applied). */
export type OrderStatsQueryInput = z.input<typeof orderStatsQuerySchema>;

/** `GET /orders/export.csv`: the same filters as the statistics. */
export const ordersExportQuerySchema = orderStatsQuerySchema.omit({
  currency: true,
});
export type OrdersExportQuery = z.infer<typeof ordersExportQuerySchema>;
export type OrdersExportQueryInput = z.input<typeof ordersExportQuerySchema>;

/** Every amount here (netRevenue, totalEarnings, refundedAmount) is in minor units. */
export const orderStatsResponseSchema = z.strictObject({
  /** Gross of successful orders minus partial refunds on those orders. */
  netRevenue: z.number().int(),
  /**
   * What was kept from paid / partially_refunded orders (fully refunded ones
   * excluded): an order's stored after_commission_amount where it has one,
   * otherwise its total less the refunds processed against it.
   */
  totalEarnings: z.number().int().nonnegative().default(0),
  /** Count of successful orders (`paid` + `partially_refunded`) only. */
  totalOrders: z.number().int().nonnegative(),
  uniqueBuyers: z.number().int().nonnegative(),
  refundedAmount: z.number().int().nonnegative(),
  currency: z.string().length(3).default("INR"),
  /**
   * Orders that reached an outcome (paid, refunded, failed, cancelled or
   * expired) under every filter but status, and how many of them were paid.
   * The success rate is one over the other.
   */
  attempts: z.number().int().nonnegative().default(0),
  successfulAttempts: z.number().int().nonnegative().default(0),
  /** What coupons took off the successful orders, minor units. */
  discountTotal: z.number().int().nonnegative().default(0),
  /** Buyers with more than one successful order among these. */
  repeatBuyers: z.number().int().nonnegative().default(0),
  /** Orders refunded in full or in part. */
  refundedOrders: z.number().int().nonnegative().default(0),
  /** Sent when the filters ask for free enrollments (`kind=free`). */
  free: freeOrderStatsSchema.optional(),
});
export type OrderStatsResponse = z.infer<typeof orderStatsResponseSchema>;

export const orderDirectRefundRequestSchema = z.strictObject({
  amount: z.number().int().positive().optional(),
  reason: z.string().max(500).optional(),
  preserveAccess: z.boolean().default(false),
  idempotencyKey: z.string().min(1).max(255).optional(),
  /**
   * Records a refund staff already made outside the platform instead of
   * sending one through the gateway. Only for an order paid by manual
   * transfer; refused for any other, and such an order is refused without it.
   */
  outsideRefund: outsideRefundSchema.optional(),
});
export type OrderDirectRefundRequest = z.infer<
  typeof orderDirectRefundRequestSchema
>;
