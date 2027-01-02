import { z } from "zod";

/**
 * The academy's own interest-free EMI: a course paid in 2 or 3 parts, each
 * opening its share of the sections. Amounts are minor units (paise).
 */
export const emiPartSchema = z.strictObject({
  number: z.number().int().min(1).max(3),
  amount: z.number().int().positive(),
  /** The 1st of the month it is asked for; for EMI 1, the day of purchase. */
  dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** The sections this EMI adds. */
  sectionIds: z.array(z.uuid()),
});
export type EmiPart = z.infer<typeof emiPartSchema>;

/** What a course is offered in, to someone who does not hold it. */
export const emiOfferSchema = z.strictObject({
  parts: z.array(emiPartSchema).min(2),
  /** The end of a fixed-time course's access, counted from EMI 1. */
  accessEndsAt: z.string().nullable(),
});
export type EmiOffer = z.infer<typeof emiOfferSchema>;

/** A learner's own plan, while an EMI of it is unpaid. */
export const emiPlanStateSchema = z.strictObject({
  paid: z.number().int().min(1),
  parts: z.array(emiPartSchema).min(2),
});
export type EmiPlanState = z.infer<typeof emiPlanStateSchema>;

/** The EMIs an order pays, for the orders pages. */
export const orderEmiSchema = z.strictObject({
  from: z.number().int().min(1),
  to: z.number().int().min(1),
  of: z.number().int().min(2),
});
export type OrderEmi = z.infer<typeof orderEmiSchema>;

/**
 * Asked with a checkout of one course. `number` is the first unpaid EMI as
 * the buyer saw it, so a page left open cannot pay the one after it.
 */
export const checkoutEmiSchema = z.strictObject({
  number: z.number().int().min(1).max(3),
  /** Every unpaid EMI in one payment. */
  rest: z.boolean().optional(),
});
export type CheckoutEmi = z.infer<typeof checkoutEmiSchema>;
