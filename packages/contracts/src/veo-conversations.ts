import { z } from "zod";

import { veoAgentCardSchema } from "./veo-agent.ts";

/** Chats with the Veo Agent, as the support team reads and answers them. */

export const VEO_CONVERSATION_LIMITS = {
  /** Chats listed at once. */
  page: 30,
  /** Messages loaded at once. */
  messages: 40,
  textMax: 4_000,
} as const;

export const veoConversationsQuerySchema = z.strictObject({
  /** In the person's name, or (three letters or more) in what was said. */
  q: z.string().trim().max(100).optional(),
  state: z.enum(["all", "taken", "mine"]).optional(),
  cursor: z.string().max(300).optional(),
});
export type VeoConversationsQuery = z.infer<typeof veoConversationsQuerySchema>;

export const veoConversationParamsSchema = z.strictObject({ roomId: z.uuid() });
export const veoConversationFileParamsSchema = z.strictObject({
  roomId: z.uuid(),
  uploadId: z.uuid(),
});
export const veoConversationMessagesQuerySchema = z.strictObject({
  before: z.coerce.number().int().positive().optional(),
});
export const veoConversationReplySchema = z.strictObject({
  /** Sent once, however often it is tried. */
  clientId: z.uuid(),
  body: z.string().trim().min(1).max(VEO_CONVERSATION_LIMITS.textMax),
});
export type VeoConversationReply = z.infer<typeof veoConversationReplySchema>;

const speakerSchema = z.enum(["person", "veo", "team"]);

export const veoConversationSummarySchema = z.object({
  roomId: z.uuid(),
  person: z.object({
    id: z.uuid(),
    name: z.string(),
    avatarUrl: z.string().nullable(),
  }),
  last: z.object({
    from: speakerSchema,
    text: z.string(),
    at: z.string(),
  }),
  /** The team member who answers now; no name when their account is gone. */
  takenOver: z
    .object({
      name: z.string().nullable(),
      mine: z.boolean(),
      since: z.string(),
    })
    .nullable(),
});
export type VeoConversationSummary = z.infer<
  typeof veoConversationSummarySchema
>;

export const veoConversationsResponseSchema = z.object({
  conversations: z.array(veoConversationSummarySchema),
  nextCursor: z.string().nullable(),
});
export type VeoConversationsResponse = z.infer<
  typeof veoConversationsResponseSchema
>;

export const veoConversationMessageSchema = z.object({
  seq: z.number().int(),
  from: speakerSchema,
  /** The team member who wrote it. */
  name: z.string().nullable(),
  body: z.string(),
  deleted: z.boolean(),
  at: z.string(),
  files: z.array(
    z.object({
      id: z.uuid(),
      kind: z.enum(["image", "video", "audio", "file"]),
      name: z.string(),
      size: z.number(),
      transcript: z.string().nullable(),
      url: z.string(),
    }),
  ),
});
export type VeoConversationMessage = z.infer<
  typeof veoConversationMessageSchema
>;

export const veoConversationResponseSchema = z.object({
  conversation: veoConversationSummarySchema,
  messages: z.array(veoConversationMessageSchema),
  /** `before` for the messages before these; null: there are none. */
  olderBefore: z.number().int().nullable(),
  /** Drafts and questions still open. */
  cards: z.array(veoAgentCardSchema),
});
export type VeoConversationResponse = z.infer<
  typeof veoConversationResponseSchema
>;
