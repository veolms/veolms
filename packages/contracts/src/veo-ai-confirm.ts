import { z } from "zod";
import { publishCodingExerciseRequestSchema } from "./coding-practice.ts";
import { freshProofSchema } from "./ai-connections.ts";
import { pendingActionStateSchema, veoAiDoorSchema } from "./veo-ai.ts";

/**
 * What a person's AI app asked them to confirm (chat-first design, section
 * 5), for our own pages only: these texts may hold learners' names.
 */
export const aiActionSchema = z.object({
  id: z.uuid(),
  /** The app's own claim of its name; null when it was asked in ProCodrr. */
  appName: z.string().nullable(),
  door: veoAiDoorSchema,
  action: z.string(),
  /** Written by the server, never by the AI. */
  summary: z.string(),
  state: pendingActionStateSchema,
  /** Confirming takes a fresh code or passkey (money, access). */
  proofNeeded: z.boolean(),
  /** Why it failed. */
  error: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
  decidedAt: z.string().nullable(),
  /** Undo works until then; null when there is nothing to undo. */
  undoUntil: z.string().nullable(),
});
export type AiAction = z.infer<typeof aiActionSchema>;

export const aiActionsResponseSchema = z.object({
  /** Newest first. */
  waiting: z.array(aiActionSchema),
  /** Decided in the last 24 hours, newest first, at most 20. */
  recent: z.array(aiActionSchema),
});
export type AiActionsResponse = z.infer<typeof aiActionsResponseSchema>;

export const aiActionDetailSchema = aiActionSchema.extend({
  /** Exactly what will change; empty once it is decided. */
  changes: z.array(
    z.object({ field: z.string(), before: z.json(), after: z.json() }),
  ),
  /** Something to know first, like how many learners are told. */
  warning: z.string().nullable(),
  /** It changed since the AI asked: confirming is refused. */
  changed: z.boolean(),
  /** This lab's tests run on the page first; `labRun` takes what they found. */
  runsLab: z.uuid().nullable(),
});
export type AiActionDetail = z.infer<typeof aiActionDetailSchema>;

export const aiActionParamsSchema = z.object({ id: z.uuid() });
export type AiActionParams = z.infer<typeof aiActionParamsSchema>;

export const confirmAiActionRequestSchema = z.strictObject({
  proof: freshProofSchema.optional(),
  labRun: publishCodingExerciseRequestSchema.optional(),
});
export type ConfirmAiActionRequest = z.output<
  typeof confirmAiActionRequestSchema
>;
