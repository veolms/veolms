import { z } from "zod";

/** What Veo Media posts (`{ id, type, created_at, data: { video } }`); only the fields read are checked. */
export const veoMediaWebhookPayloadSchema = z.looseObject({
  type: z.string(),
  data: z
    .looseObject({
      video: z
        .looseObject({
          id: z.string().min(1),
          duration: z.number().nullable().optional(),
          revision: z.number().int().nullable().optional(),
          // Sent by newer Veo Media: where the revision plays from.
          folder: z.string().min(1).optional(),
          outputs: z
            .looseObject({
              hls: z.string().min(1),
              dash: z.string().min(1),
              final: z.boolean(),
            })
            .nullable()
            .optional(),
          error: z
            .looseObject({
              code: z.string(),
              message: z.string().nullable().optional(),
            })
            .nullable()
            .optional(),
        })
        .optional(),
    })
    .optional(),
});
export type VeoMediaWebhookPayload = z.infer<
  typeof veoMediaWebhookPayloadSchema
>;

export const veoMediaWebhookResponseSchema = z.object({
  success: z.boolean(),
  status: z.string(),
  keyCheck: z.string().optional(),
});
