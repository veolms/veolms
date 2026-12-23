import { z } from "zod";

/*
 * A channel's results and leads. Email and WhatsApp answer in one shape, so
 * one set of screens serves both.
 */

/** The periods the screens offer, in days. */
export const MARKETING_PERIODS = [7, 30, 90] as const;
export type MarketingPeriod = (typeof MARKETING_PERIODS)[number];
export const DEFAULT_MARKETING_PERIOD: MarketingPeriod = 30;

const days = z.coerce
  .number()
  .int()
  .min(1)
  .max(365)
  .default(DEFAULT_MARKETING_PERIOD);
const dateTime = z.iso.datetime();

export const marketingSalesSchema = z.object({
  orders: z.number().int(),
  /** In the smallest unit (paise). */
  amount: z.number().int(),
  currency: z.string(),
});
export type MarketingSales = z.infer<typeof marketingSalesSchema>;

export const marketingOverviewQuerySchema = z.object({ days });
export type MarketingOverviewQuery = z.infer<
  typeof marketingOverviewQuerySchema
>;

/** What was sent in the period, and what came of it. */
export const marketingOverviewSchema = z.object({
  sent: z.number().int(),
  /** Null where the channel does not say. */
  delivered: z.number().int().nullable(),
  opened: z.number().int(),
  clicked: z.number().int(),
  replied: z.number().int().nullable(),
  stopped: z.number().int(),
  failed: z.number().int(),
  leads: z.number().int(),
  sales: marketingSalesSchema,
});
export type MarketingOverview = z.infer<typeof marketingOverviewSchema>;

export const marketingLeadsQuerySchema = z.object({
  days,
  /** A name, username, address or number. */
  search: z.string().trim().max(100).optional(),
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type MarketingLeadsQuery = z.infer<typeof marketingLeadsQuerySchema>;

/** Someone who tapped a link or replied, and has bought nothing since. */
export const marketingLeadSchema = z.object({
  /** Their account's id, or their place in a list. */
  id: z.uuid(),
  /** Null for someone from outside. */
  userId: z.uuid().nullable(),
  name: z.string(),
  username: z.string().nullable(),
  /** Their email address or WhatsApp number. */
  contact: z.string().nullable(),
  tapped: z.boolean(),
  replied: z.boolean(),
  /** The message they last answered. */
  campaignId: z.uuid(),
  campaignName: z.string(),
  at: dateTime,
});
export type MarketingLead = z.infer<typeof marketingLeadSchema>;

export const marketingLeadsResponseSchema = z.object({
  leads: z.array(marketingLeadSchema),
  nextCursor: z.string().nullable(),
});
export type MarketingLeadsResponse = z.infer<
  typeof marketingLeadsResponseSchema
>;

export const marketingAnalyticsQuerySchema = z.object({
  days,
  /** Whose midnight splits the days: "Asia/Kolkata". */
  timeZone: z
    .string()
    .max(64)
    .regex(/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/u)
    .refine((zone) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: zone });
        return true;
      } catch {
        return false;
      }
    }, "Unknown time zone")
    .default("UTC"),
});
export type MarketingAnalyticsQuery = z.infer<
  typeof marketingAnalyticsQuerySchema
>;

const dayCounts = z.object({
  sent: z.number().int(),
  opened: z.number().int(),
  clicked: z.number().int(),
});
export type MarketingDayCounts = z.infer<typeof dayCounts>;

/** Email and WhatsApp side by side. */
export const marketingAnalyticsSchema = z.object({
  email: marketingOverviewSchema,
  whatsapp: marketingOverviewSchema,
  /** By the day a message was sent; a day without any has zeros. */
  days: z.array(
    z.object({ day: z.iso.date(), email: dayCounts, whatsapp: dayCounts }),
  ),
  /** What was sent in the period, most clicked first. */
  best: z.array(
    dayCounts.extend({
      channel: z.enum(["email", "whatsapp"]),
      id: z.uuid(),
      name: z.string(),
      /** Set when it is an automation's email. */
      automationKey: z.string().nullable(),
      sentAt: dateTime,
      sales: marketingSalesSchema,
    }),
  ),
});
export type MarketingAnalytics = z.infer<typeof marketingAnalyticsSchema>;
export type MarketingBestCampaign = MarketingAnalytics["best"][number];
