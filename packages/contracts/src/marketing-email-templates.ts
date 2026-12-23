import { z } from "zod";

import {
  MARKETING_PREHEADER_MAX,
  MARKETING_SUBJECT_MAX,
  MARKETING_TEMPLATE_KEYS,
  MARKETING_THEMES,
  marketingBlocksSchema,
  marketingDesignSchema,
} from "./marketing.ts";

/*
 * The academy's own email templates: used by campaigns and automations, which
 * each keep a copy, so changing or deleting one changes nothing already made.
 */

const name = z.string().trim().min(1, "Name the template").max(80);

export const marketingEmailTemplateSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  subject: z.string(),
  theme: z.enum(MARKETING_THEMES),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type MarketingEmailTemplateSummary = z.infer<
  typeof marketingEmailTemplateSummarySchema
>;

/** What a template holds; the ready-made ones have the same. */
export const marketingEmailContentSchema = z.object({
  subject: z.string(),
  preheader: z.string(),
  blocks: marketingBlocksSchema,
  design: marketingDesignSchema,
});
export type MarketingEmailContent = z.infer<typeof marketingEmailContentSchema>;

export const marketingEmailTemplateSchema =
  marketingEmailTemplateSummarySchema.extend(marketingEmailContentSchema.shape);
export type MarketingEmailTemplate = z.infer<
  typeof marketingEmailTemplateSchema
>;

export const MARKETING_TEMPLATE_SORTS = ["updated", "newest", "name"] as const;
export type MarketingTemplateSort = (typeof MARKETING_TEMPLATE_SORTS)[number];

export const marketingEmailTemplatesQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  sort: z.enum(MARKETING_TEMPLATE_SORTS).default("updated"),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type MarketingEmailTemplatesQuery = z.infer<
  typeof marketingEmailTemplatesQuerySchema
>;

export const marketingEmailTemplatesResponseSchema = z.object({
  templates: z.array(marketingEmailTemplateSummarySchema),
  nextOffset: z.number().int().nullable(),
});
export type MarketingEmailTemplatesResponse = z.infer<
  typeof marketingEmailTemplatesResponseSchema
>;

export const createMarketingEmailTemplateRequestSchema = z.object({
  /** Left out: the source's own name. */
  name: name.optional(),
  /** What it starts as. */
  from: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("ready"),
      key: z.enum(MARKETING_TEMPLATE_KEYS),
    }),
    z.object({ type: z.literal("template"), id: z.uuid() }),
    // A campaign or an automation's email, saved for next time.
    z.object({ type: z.literal("email"), id: z.uuid() }),
  ]),
});
export type CreateMarketingEmailTemplateRequest = z.infer<
  typeof createMarketingEmailTemplateRequestSchema
>;

/** Any left out stay as they are. */
export const updateMarketingEmailTemplateRequestSchema = z.object({
  name: name.optional(),
  subject: z.string().trim().max(MARKETING_SUBJECT_MAX).optional(),
  preheader: z.string().trim().max(MARKETING_PREHEADER_MAX).optional(),
  blocks: marketingBlocksSchema.optional(),
  design: marketingDesignSchema.optional(),
});
export type UpdateMarketingEmailTemplateRequest = z.infer<
  typeof updateMarketingEmailTemplateRequestSchema
>;
