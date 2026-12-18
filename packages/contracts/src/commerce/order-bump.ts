import { z } from "zod";

export const orderBumpParentTypeSchema = z.enum(["course", "bundle"]);
export type OrderBumpParentType = z.infer<typeof orderBumpParentTypeSchema>;

export const orderBumpStatusSchema = z.enum([
  "draft",
  "published",
  "paused",
  "archived",
]);
export type OrderBumpStatus = z.infer<typeof orderBumpStatusSchema>;

const isoDateTime = z.iso.datetime({ offset: true });

/** What an owner saves: the add-on a course or bundle offers at checkout. */
export const orderBumpDraftInputSchema = z.strictObject({
  bumpType: orderBumpParentTypeSchema,
  bumpId: z.uuid(),
  headline: z.string().trim().min(1).max(80),
  description: z.string().trim().max(400).default(""),
  imageMediaId: z.uuid().nullable(),
  /** Minor units, a whole multiple of the currency's major unit. */
  price: z.number().int(),
  currency: z.string().length(3),
  /** Minor units; set together with `intlCurrency`. */
  intlPrice: z.number().int().nullable(),
  intlCurrency: z.string().length(3).nullable(),
  startsAt: isoDateTime.nullable(),
  endsAt: isoDateTime.nullable(),
});
export type OrderBumpDraftInput = z.infer<typeof orderBumpDraftInputSchema>;

export const orderBumpVersionViewSchema = z.strictObject({
  id: z.uuid(),
  version: z.number().int(),
  bumpType: orderBumpParentTypeSchema,
  bumpId: z.uuid(),
  headline: z.string(),
  description: z.string(),
  imageMediaId: z.uuid().nullable(),
  imageUrl: z.string().nullable(),
  bumpTitle: z.string(),
  price: z.number().int(),
  currency: z.string(),
  intlPrice: z.number().int().nullable(),
  intlCurrency: z.string().nullable(),
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
});
export type OrderBumpVersionView = z.infer<typeof orderBumpVersionViewSchema>;

export const orderBumpWarningSchema = z.enum([
  "bump_unavailable",
  "price_not_below_normal",
  "currency_mismatch",
  "overlap",
]);
export type OrderBumpWarning = z.infer<typeof orderBumpWarningSchema>;

export const orderBumpStatsSchema = z.strictObject({
  offered: z.number().int(),
  accepted: z.number().int(),
  /** One decimal; null when nothing was offered yet. */
  takeRatePercent: z.number().nullable(),
  revenue: z.array(
    z.strictObject({
      currency: z.string(),
      amount: z.number().int(),
      refunded: z.number().int(),
    }),
  ),
});
export type OrderBumpStats = z.infer<typeof orderBumpStatsSchema>;

export const orderBumpOfferViewSchema = z.strictObject({
  id: z.uuid(),
  status: orderBumpStatusSchema,
  published: orderBumpVersionViewSchema.nullable(),
  draft: orderBumpVersionViewSchema.nullable(),
  warnings: z.array(orderBumpWarningSchema),
  stats: orderBumpStatsSchema,
});
export type OrderBumpOfferView = z.infer<typeof orderBumpOfferViewSchema>;
