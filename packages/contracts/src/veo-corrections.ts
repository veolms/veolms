import { z } from "zod";

import {
  supportTicketCategorySchema,
  supportTicketKindSchema,
} from "./support.ts";

/** An example is one short sentence. */
export const VEO_EXAMPLE_MAX = 120;

/** What the team changed on a ticket the Veo Agent made. */
export const veoCorrectionSchema = z.object({
  id: z.uuid(),
  ticket: z.object({
    id: z.uuid(),
    number: z.number().int(),
    title: z.string(),
    kind: supportTicketKindSchema,
  }),
  changedAt: z.string(),
  changedBy: z.string().nullable(),
  oldCategory: supportTicketCategorySchema,
  newCategory: supportTicketCategorySchema,
  /** Null: the owner was not changed. */
  owner: z.object({ from: z.string(), to: z.string() }).nullable(),
  /** The approved example; while it waits, one to start from. */
  example: z.string(),
  version: z.number().int(),
});
export type VeoCorrection = z.infer<typeof veoCorrectionSchema>;

export const veoCorrectionsResponseSchema = z.object({
  /** The newest ones an admin has not looked at yet, and how many wait. */
  waiting: z.array(veoCorrectionSchema),
  waitingTotal: z.number().int(),
  /** What the agent uses as examples. */
  approved: z.array(veoCorrectionSchema),
});
export type VeoCorrectionsResponse = z.infer<
  typeof veoCorrectionsResponseSchema
>;

export const veoCorrectionParamsSchema = z.strictObject({
  correctionId: z.uuid(),
});
export const veoCorrectionReviewRequestSchema = z.strictObject({
  version: z.number().int().positive(),
});
export const veoCorrectionApproveRequestSchema =
  veoCorrectionReviewRequestSchema.extend({
    example: z.string().trim().min(3).max(VEO_EXAMPLE_MAX),
  });
export type VeoCorrectionApproveRequest = z.infer<
  typeof veoCorrectionApproveRequestSchema
>;

export const VEO_OVERVIEW_DAYS = [7, 30] as const;
export type VeoOverviewDays = (typeof VEO_OVERVIEW_DAYS)[number];
export const veoOverviewQuerySchema = z.strictObject({
  days: z.coerce
    .number()
    .pipe(z.union([z.literal(7), z.literal(30)]))
    .default(7),
});

/** How the agent did in the last days. */
export const veoOverviewResponseSchema = z.object({
  days: z.number().int(),
  /** New tickets it made. */
  tickets: z.number().int(),
  /** Messages it had no answer to. */
  unanswered: z.number().int(),
  /** Its tickets whose category or owner the team changed. */
  corrections: z.number().int(),
  /** Messages it could not read. */
  failed: z.number().int(),
  /** What the AI calls cost, and the part of it spent on silent tests. */
  costUsd: z.number(),
  trialCostUsd: z.number(),
});
export type VeoOverviewResponse = z.infer<typeof veoOverviewResponseSchema>;
