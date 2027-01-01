import { z } from "zod";

/**
 * The filters the academy's Orders screen combines: several courses, coupons,
 * countries or statuses at once, each either kept (include) or left out (exclude).
 * Shared by the orders list, its statistics and its CSV export, so the three
 * always describe the same orders.
 */

/** Most ids one filter may name; more is refused rather than truncated. */
export const ORDER_FILTER_MAX_IDS = 200;

/** Default page size for the admin Orders screen. */
export const ORDERS_DEFAULT_PAGE_SIZE = 20;

/** Quick row-count presets shown by the Orders "Rows per page" menu. */
export const ORDERS_PAGE_SIZE_PRESETS = [10, 20, 30, 50, 100] as const;

/** Maximum rows per page accepted for admin orders pagination (presets + custom). */
export const ORDERS_MAX_PAGE_SIZE = 500;

/** Collapse middle rows once one Orders page holds more than this many orders. */
export const ORDERS_COLLAPSE_THRESHOLD = 25;

/** Rows shown initially at the top of a collapsed Orders page. */
export const ORDERS_COLLAPSED_HEAD_COUNT = 5;

/** Rows shown initially at the bottom of a collapsed Orders page. */
export const ORDERS_COLLAPSED_TAIL_COUNT = 15;

/** Sentinel filter value matching orders whose country is unknown (`null`). */
export const ORDER_COUNTRY_UNKNOWN = "unknown" as const;

/**
 * Normalizes a two-letter country code to uppercase ISO 3166-1 alpha-2, or
 * `null` when missing or unknown (`"XX"`, Tor `"T1"`, etc.).
 */
export function normalizeOrderCountry(
  country: string | null | undefined,
): string | null {
  const code = country?.trim().toUpperCase();
  return code && /^[A-Z]{2}$/.test(code) && code !== "XX" ? code : null;
}

/** `include` keeps orders with any named value; `exclude` keeps every other. */
export const orderFilterModeSchema = z.enum(["include", "exclude"]);
export type OrderFilterMode = z.infer<typeof orderFilterModeSchema>;

/**
 * What was sold: `paid` is an order with a price before discounts (a coupon
 * taking all of it off still makes a paid order), `free` a free enrollment.
 */
export const orderKindSchema = z.enum(["paid", "free"]);
export type OrderKind = z.infer<typeof orderKindSchema>;

/**
 * A country filter value: uppercase ISO 3166-1 alpha-2 code (excluding
 * unknown placeholders) or `"unknown"` for orders without a recorded country.
 */
export const orderCountryFilterCodeSchema = z
  .string()
  .trim()
  .transform((value) =>
    value.toLowerCase() === ORDER_COUNTRY_UNKNOWN
      ? ORDER_COUNTRY_UNKNOWN
      : value.toUpperCase(),
  )
  .pipe(
    z
      .string()
      .refine(
        (code) =>
          code === ORDER_COUNTRY_UNKNOWN ||
          (/^[A-Z]{2}$/.test(code) && code !== "XX"),
        { message: "Invalid country filter code" },
      ),
  );

/** Country filter values separated by commas, as a query string carries a list. */
export const countryListSchema = z
  .string()
  .max(ORDER_FILTER_MAX_IDS * 10)
  .transform((value) =>
    value
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean),
  )
  .pipe(
    z
      .array(orderCountryFilterCodeSchema)
      .min(1)
      .max(ORDER_FILTER_MAX_IDS)
      .transform((codes) => [...new Set(codes)]),
  );

/** Ids separated by commas, as a query string carries a list. */
export const uuidListSchema = z
  .string()
  .max(ORDER_FILTER_MAX_IDS * 37)
  .transform((value) =>
    value
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.uuid()).min(1).max(ORDER_FILTER_MAX_IDS));

/** The fields of the shared filter that are not statuses. */
export const orderFilterFieldsShape = {
  courseIds: uuidListSchema.optional(),
  courseMode: orderFilterModeSchema.default("include"),
  couponIds: uuidListSchema.optional(),
  couponMode: orderFilterModeSchema.default("include"),
  countries: countryListSchema.optional(),
  countryMode: orderFilterModeSchema.default("include"),
  statusMode: orderFilterModeSchema.default("include"),
  kind: orderKindSchema.optional(),
};

/**
 * A country represented in the academy's orders (`"unknown"` stands in for
 * orders where no country was recorded).
 */
export const orderCountryOptionSchema = z.strictObject({
  // A plain check, not the filter's normalizing transform: a response is
  // encoded, and a one-way transform can't be (ZodEncodeError).
  code: z.union([
    z.literal(ORDER_COUNTRY_UNKNOWN),
    z
      .string()
      .regex(/^[A-Z]{2}$/)
      .refine((code) => code !== "XX"),
  ]),
  orderCount: z.number().int().nonnegative(),
});
export type OrderCountryOption = z.infer<typeof orderCountryOptionSchema>;

export const orderCountryOptionsResponseSchema = z.strictObject({
  countries: z.array(orderCountryOptionSchema),
});
export type OrderCountryOptionsResponse = z.infer<
  typeof orderCountryOptionsResponseSchema
>;

/** Today's rates, to show revenue in another currency: units per US dollar. */
export const exchangeRatesResponseSchema = z.strictObject({
  perUsd: z.record(z.string(), z.number().positive()),
});
export type ExchangeRatesResponse = z.infer<typeof exchangeRatesResponseSchema>;

/**
 * A course the Orders screen can filter by: the published ones and any other
 * that has orders (an archived course still has its sales).
 */
export const orderCourseOptionSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  isFree: z.boolean(),
  /** What a learner pays, minor units; 0 for a free course. */
  price: z.number().int().nonnegative(),
  currency: z.string().length(3),
  thumbnailUrl: z.string().nullable(),
});
export type OrderCourseOption = z.infer<typeof orderCourseOptionSchema>;

export const orderCourseOptionsResponseSchema = z.strictObject({
  courses: z.array(orderCourseOptionSchema),
});
export type OrderCourseOptionsResponse = z.infer<
  typeof orderCourseOptionsResponseSchema
>;

/** Figures only a view of free enrollments shows. */
export const freeOrderStatsSchema = z.strictObject({
  enrollments: z.number().int().nonnegative(),
  uniqueLearners: z.number().int().nonnegative(),
  mostEnrolled: z
    .strictObject({
      courseId: z.uuid(),
      title: z.string(),
      enrollments: z.number().int().nonnegative(),
    })
    .nullable(),
  /** Learners among them who have also bought a paid course, at any time. */
  alsoBoughtPaid: z.number().int().nonnegative(),
});
export type FreeOrderStats = z.infer<typeof freeOrderStatsSchema>;
