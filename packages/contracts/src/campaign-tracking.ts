import { z } from "zod";

import {
  marketingAnalyticsQuerySchema,
  marketingSalesSchema,
} from "./marketing-overview.ts";

/*
 * Where visitors and orders come from (docs/campaign-tracking.md): a page
 * opened from outside the site is a visit, and an order is credited to the
 * buyer's last visit that did not come directly.
 */

export const VISIT_CHANNELS = [
  "whatsapp",
  "email",
  "youtube",
  "instagram",
  "facebook",
  "telegram",
  "linkedin",
  "x",
  "search",
  "other",
  "direct",
] as const;
export const visitChannelSchema = z.enum(VISIT_CHANNELS);
export type VisitChannel = z.infer<typeof visitChannelSchema>;

/** A name as a tidy UTM value: "Diwali Offer!" is "diwali-offer". */
export function utmWord(name: string): string {
  return (
    name
      .toLowerCase()
      // Marks are kept: in many scripts they are part of the letter.
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-+/u, "")
      .slice(0, 120)
      // A cut can leave a dash, or half of a letter.
      .replace(/[-\uD800-\uDBFF]+$/u, "")
  );
}

/** The UTM medium a link gets when none is typed, by where it is shared. */
export const CHANNEL_MEDIUMS: Record<
  Exclude<VisitChannel, "direct">,
  string
> = {
  whatsapp: "message",
  email: "email",
  youtube: "video",
  instagram: "social",
  facebook: "social",
  telegram: "social",
  linkedin: "social",
  x: "social",
  search: "organic",
  other: "referral",
};

/** How long after a visit an order still counts for it. */
export const ORDER_SOURCE_DAYS = 30;

/** The parameters that tell a page which link or message led to it. */
export const VISIT_LINK_PARAM = "vl";
export const VISIT_MESSAGE_PARAM = "vm";

/** Stored in lowercase, so "YouTube" and "youtube" are one. */
export const utmValueSchema = z.string().trim().toLowerCase().min(1).max(120);

/** An unusable value from an address is dropped; the visit still counts. */
const looseUtm = utmValueSchema.nullable().catch(null).default(null);

export const recordVisitRequestSchema = z.object({
  /**
   * Made by the page for this arrival, the same when it asks again, so a
   * retried visit counts once. Pages opened before a release send none.
   */
  visitId: z.uuid().optional().catch(undefined),
  /** The page's path, without its query. */
  path: z.string().startsWith("/").max(500),
  /** Where it was opened from; only the host is sent. */
  referrerHost: z.string().trim().max(253).nullable().catch(null).default(null),
  utm: z
    .object({
      source: looseUtm,
      medium: looseUtm,
      campaign: looseUtm,
      content: looseUtm,
      term: looseUtm,
    })
    .nullable()
    .catch(null)
    .default(null),
  /** `VISIT_LINK_PARAM`: the short link that led here. */
  linkId: z.uuid().nullable().catch(null).default(null),
  /** `VISIT_MESSAGE_PARAM`: the signed token of the message that led here. */
  message: z.string().max(300).nullable().catch(null).default(null),
});
export type RecordVisitRequest = z.input<typeof recordVisitRequestSchema>;

/** How the page celebrates an offer. */
export const OFFER_CELEBRATIONS = [
  "poppers",
  "ribbons",
  "sparkles",
  "none",
] as const;
export const offerCelebrationSchema = z.enum(OFFER_CELEBRATIONS);
export type OfferCelebration = z.infer<typeof offerCelebrationSchema>;

export const DEFAULT_OFFER_TITLE = "Congratulations, offer unlocked!";

/** What a link gives whoever opens it. */
/** What one course costs with a coupon, as checkout would charge it. */
export const couponCoursePriceSchema = z.object({
  courseId: z.uuid(),
  /** Whole units of the course's own currency, as its listed price. */
  price: z.number().int().nonnegative(),
  /** The price it was worked out from, so an outdated one can be told. */
  listedPrice: z.number().int().nonnegative(),
  /** What the coupon takes off that price, rounded. */
  percentOff: z.number().int(),
  /** The same for buyers outside India, in minor units; null without one. */
  internationalPriceMinor: z.number().int().nonnegative().nullable(),
  internationalListedPriceMinor: z.number().int().nonnegative().nullable(),
});
export type CouponCoursePrice = z.infer<typeof couponCoursePriceSchema>;

export const linkOfferSchema = z.object({
  linkId: z.uuid(),
  title: z.string(),
  message: z.string().nullable(),
  celebration: offerCelebrationSchema,
  coupon: z
    .object({
      code: z.string(),
      /**
       * Both null when courses have different terms and the link does not
       * open one of them: no single amount would be true.
       */
      discountType: z.enum(["percentage", "fixed"]).nullable(),
      discountValue: z.number().nullable(),
      /** The highest saving on any course, when both above are null. */
      upToPercent: z.number().int().positive().nullable(),
      /** Every published course it takes something off, here or abroad. */
      coursePrices: z.array(couponCoursePriceSchema),
      expiresAt: z.iso.datetime(),
      /** The only courses it is for; null when it is for all of them. */
      courseIds: z.array(z.uuid()).nullable(),
      /** `used`: this person has used it up. */
      state: z.enum(["active", "not_started", "ended", "used"]),
    })
    .nullable(),
});
export type LinkOffer = z.infer<typeof linkOfferSchema>;

export const recordVisitResponseSchema = z.object({
  offer: linkOfferSchema.nullable(),
});
export type RecordVisitResponse = z.infer<typeof recordVisitResponseSchema>;

/** The offer of a link opened before, as it stands now. */
export const linkOfferParamsSchema = z.object({ linkId: z.uuid() });
export type LinkOfferResponse = RecordVisitResponse;

export const marketingSourcesQuerySchema = marketingAnalyticsQuerySchema.pick({
  days: true,
});
export type MarketingSourcesQuery = z.infer<typeof marketingSourcesQuerySchema>;

/** Visitors, and what they bought. An order is in one row only. */
const sourceResultsSchema = z.object({
  visitors: z.number().int(),
  sales: marketingSalesSchema,
  /** Joined for free, or with a coupon that covers all of it. */
  freeOrders: z.number().int(),
});
export type SourceResults = z.infer<typeof sourceResultsSchema>;

export const marketingSourcesSchema = z.object({
  /** When the first visit was counted; null before that. */
  since: z.iso.datetime().nullable(),
  /** Every channel with a visitor or an order, most sales first. */
  channels: z.array(
    sourceResultsSchema.extend({ channel: visitChannelSchema }),
  ),
  links: z.array(
    sourceResultsSchema.extend({
      id: z.uuid(),
      name: z.string().nullable(),
      path: z.string(),
      channel: visitChannelSchema.nullable(),
    }),
  ),
  /** WhatsApp templates, by the messages that led to a visit. */
  templates: z.array(
    sourceResultsSchema.extend({
      id: z.uuid(),
      name: z.string(),
      language: z.string(),
    }),
  ),
});
export type MarketingSources = z.infer<typeof marketingSourcesSchema>;
