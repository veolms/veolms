import { z } from "zod";

import {
  CHAT_BODY_MAX_CHARS,
  chatSenderRoleSchema,
  chatUploadKindSchema,
} from "./chat.ts";

/**
 * Chat assistants: a chat member ("Claude") that admins and instructors talk
 * to in a private chat, backed by an outside agent service. People use the
 * normal chat routes to write; these routes find or open the chat, show the
 * status cards and stop a running request. The agent service uses the
 * `/assistant/agent/*` routes with `Authorization: Assistant <token>`.
 */

/** The scheme of the agent's Authorization header. */
export const ASSISTANT_AUTH_SCHEME = "Assistant";

export const ASSISTANT_ERROR_CODES = {
  disabled: "ASSISTANT_DISABLED",
  notAllowed: "ASSISTANT_NOT_ALLOWED",
  tokenInvalid: "ASSISTANT_TOKEN_INVALID",
  cardNotFound: "ASSISTANT_CARD_NOT_FOUND",
  cardFinished: "ASSISTANT_CARD_FINISHED",
  roomNotFound: "ASSISTANT_ROOM_NOT_FOUND",
  fileTooLarge: "ASSISTANT_FILE_TOO_LARGE",
  fileType: "ASSISTANT_FILE_TYPE",
  modelNotOffered: "ASSISTANT_MODEL_NOT_OFFERED",
} as const;

export const ASSISTANT_LIMITS = {
  titleChars: 120,
  /** A streamed reply on a card (its chat message keeps the end). */
  replyChars: 12_000,
  /** What one reply may hold: text, plan, tool steps, pictures (blocks). */
  replyBlocks: 300,
  replyBlockIdChars: 64,
  /** All the words of one reply's text blocks together. */
  replyTextChars: 40_000,
  thinkingChars: 8_000,
  toolNameChars: 60,
  toolTitleChars: 200,
  toolDetailChars: 2_000,
  toolOutputChars: 4_000,
  planItems: 40,
  planItemChars: 200,
  /** Changes in one live update from the agent. */
  replyOpsPerUpdate: 200,
  profileNameChars: 40,
  steps: 20,
  stepLabelChars: 80,
  links: 10,
  linkLabelChars: 40,
  inboxMaxWaitSeconds: 25,
  inboxMaxItems: 50,
  uploadMaxBytes: 50 * 1024 * 1024,
  cardsPerPage: 50,
  /** Cards back to the oldest message a chat has loaded, at most. */
  cardsFromSeqMax: 500,
} as const;

export const assistantCardKindSchema = z.enum([
  "fix",
  "build",
  "research",
  "ask",
  "review",
]);
export type AssistantCardKind = z.infer<typeof assistantCardKindSchema>;

export const assistantCardStateSchema = z.enum([
  "queued",
  "running",
  "waiting",
  "done",
  "failed",
  "stopped",
]);
export type AssistantCardState = z.infer<typeof assistantCardStateSchema>;

/** Finished cards cannot change any more. */
export const ASSISTANT_FINISHED_STATES: readonly AssistantCardState[] = [
  "done",
  "failed",
  "stopped",
];

export const assistantCardStepSchema = z.strictObject({
  label: z.string().trim().min(1).max(ASSISTANT_LIMITS.stepLabelChars),
  state: z.enum(["pending", "active", "done", "failed", "skipped"]),
});
export type AssistantCardStep = z.infer<typeof assistantCardStepSchema>;

export const assistantCardLinkSchema = z.strictObject({
  label: z.string().trim().min(1).max(ASSISTANT_LIMITS.linkLabelChars),
  url: z
    .url()
    .max(2000)
    .refine((value) => value.startsWith("https://"), "Links must be https"),
});
export type AssistantCardLink = z.infer<typeof assistantCardLinkSchema>;

// ------------------------------------------------- model and effort choice

/** The models people may pick (Claude Code aliases: always the latest). */
export const assistantModelSchema = z.enum(["opus", "sonnet", "haiku"]);
export type AssistantModel = z.infer<typeof assistantModelSchema>;
export const ASSISTANT_MODELS: ReadonlyArray<{
  id: AssistantModel;
  label: string;
  hint: string;
}> = [
  { id: "opus", label: "Opus", hint: "Most capable, for fixes and features" },
  { id: "sonnet", label: "Sonnet", hint: "Fast and capable" },
  { id: "haiku", label: "Haiku", hint: "Fastest, for quick questions" },
];

/** How hard Claude thinks before answering (Claude Code --effort). */
export const assistantEffortSchema = z.enum([
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
export type AssistantEffort = z.infer<typeof assistantEffortSchema>;
export const ASSISTANT_EFFORTS: ReadonlyArray<{
  id: AssistantEffort;
  label: string;
  hint: string;
}> = [
  { id: "low", label: "Low", hint: "Quickest answers" },
  { id: "medium", label: "Medium", hint: "Balanced (default)" },
  { id: "high", label: "High", hint: "Thinks more" },
  { id: "xhigh", label: "Extra high", hint: "For hard problems" },
  { id: "max", label: "Max", hint: "Slowest, most thorough" },
];

export const ASSISTANT_DEFAULT_OPTIONS = {
  model: "opus",
  effort: "medium",
} as const satisfies { model: AssistantModel; effort: AssistantEffort };

/** What a person chose for their next requests. */
export const assistantOptionsSchema = z.object({
  model: assistantModelSchema,
  effort: assistantEffortSchema,
});
export type AssistantOptions = z.infer<typeof assistantOptionsSchema>;

// ---------------------------------------------------------- reply blocks

/**
 * A reply as the Claude app shows it, in the order things happened: words,
 * the plan (a checklist), each tool step (a command, a file read or edit),
 * thinking, pictures, a question back, and notes. The agent adds and
 * changes blocks while Claude works; finished replies never change.
 */
const blockId = z.string().min(1).max(ASSISTANT_LIMITS.replyBlockIdChars);
const isoTime = z.string().max(40);

export const assistantTextBlockSchema = z.strictObject({
  id: blockId,
  type: z.literal("text"),
  text: z.string().max(ASSISTANT_LIMITS.replyChars),
});
export const assistantThinkingBlockSchema = z.strictObject({
  id: blockId,
  type: z.literal("thinking"),
  text: z.string().max(ASSISTANT_LIMITS.thinkingChars),
  startedAt: isoTime,
  endedAt: isoTime.nullable(),
});
export const assistantToolStateSchema = z.enum(["running", "done", "failed"]);
export const assistantToolBlockSchema = z.strictObject({
  id: blockId,
  type: z.literal("tool"),
  /** Claude Code's tool name: Read, Bash, Edit, Grep, WebFetch… */
  tool: z.string().min(1).max(ASSISTANT_LIMITS.toolNameChars),
  /** One line for people ("Ran pnpm typecheck"). */
  title: z.string().max(ASSISTANT_LIMITS.toolTitleChars),
  /** The command or input, secrets masked. */
  detail: z.string().max(ASSISTANT_LIMITS.toolDetailChars).nullable(),
  /** The end of what it printed, secrets masked. */
  output: z.string().max(ASSISTANT_LIMITS.toolOutputChars).nullable(),
  state: assistantToolStateSchema,
  startedAt: isoTime,
  endedAt: isoTime.nullable(),
});
export const assistantPlanItemSchema = z.strictObject({
  text: z.string().min(1).max(ASSISTANT_LIMITS.planItemChars),
  state: z.enum(["pending", "active", "done"]),
});
export const assistantPlanBlockSchema = z.strictObject({
  id: blockId,
  type: z.literal("plan"),
  items: z.array(assistantPlanItemSchema).max(ASSISTANT_LIMITS.planItems),
});
export const assistantImageBlockSchema = z.strictObject({
  id: blockId,
  type: z.literal("image"),
  /** The assistant's chat message that carries the picture. */
  messageSeq: z.number().int().min(1),
  attachmentId: z.uuid(),
  name: z.string().max(200),
  width: z.number().int().min(1).nullable(),
  height: z.number().int().min(1).nullable(),
});
export const assistantQuestionBlockSchema = z.strictObject({
  id: blockId,
  type: z.literal("question"),
  text: z.string().min(1).max(2_000),
});
export const assistantNoticeBlockSchema = z.strictObject({
  id: blockId,
  type: z.literal("notice"),
  tone: z.enum(["info", "warning", "error"]),
  text: z.string().min(1).max(2_000),
});
export const assistantReplyBlockSchema = z.discriminatedUnion("type", [
  assistantTextBlockSchema,
  assistantThinkingBlockSchema,
  assistantToolBlockSchema,
  assistantPlanBlockSchema,
  assistantImageBlockSchema,
  assistantQuestionBlockSchema,
  assistantNoticeBlockSchema,
]);
export type AssistantReplyBlock = z.infer<typeof assistantReplyBlockSchema>;
export type AssistantToolBlock = z.infer<typeof assistantToolBlockSchema>;
export type AssistantPlanBlock = z.infer<typeof assistantPlanBlockSchema>;
export type AssistantImageBlock = z.infer<typeof assistantImageBlockSchema>;

/**
 * One change to a reply: words added to a text or thinking block, or a
 * block added or replaced (same id).
 */
export const assistantReplyOpSchema = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("append"),
    id: blockId,
    text: z.string().min(1).max(ASSISTANT_LIMITS.replyChars),
  }),
  z.strictObject({ op: z.literal("put"), block: assistantReplyBlockSchema }),
]);
export type AssistantReplyOp = z.infer<typeof assistantReplyOpSchema>;

export const assistantCardSchema = z.object({
  id: z.uuid(),
  roomId: z.uuid(),
  /** The card's own chat message (null until it is posted). */
  messageSeq: z.number().int().nullable(),
  /** The person's message that started this request. */
  requestSeq: z.number().int(),
  kind: assistantCardKindSchema,
  title: z.string(),
  state: assistantCardStateSchema,
  steps: z.array(assistantCardStepSchema),
  links: z.array(assistantCardLinkSchema),
  /**
   * The reply the assistant is writing, streamed in as it comes (Markdown),
   * as on Claude.ai. Null: an older card that shows its steps only.
   */
  text: z.string().nullable(),
  /** The reply in blocks (newer agents); empty for older cards. */
  blocks: z.array(assistantReplyBlockSchema),
  /** Goes up by one with every change: live updates apply in order. */
  version: z.number().int(),
  /** The model that answered ("claude-opus-5-5") and the effort used. */
  model: z.string().nullable(),
  effort: assistantEffortSchema.nullable(),
  /** When Claude started on it (null while queued). */
  startedAt: z.string().nullable(),
  stopRequested: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type AssistantCard = z.infer<typeof assistantCardSchema>;

/**
 * A live change to a card, pushed over the chat stream ("assistant.card"):
 * apply it when you hold `version - 1`, else load the card again.
 */
export const assistantCardEventSchema = z.object({
  roomId: z.uuid(),
  cardId: z.uuid(),
  version: z.number().int(),
  /** Null: too big to send; load the card. */
  change: z
    .object({
      ops: z.array(assistantReplyOpSchema),
      state: assistantCardStateSchema.optional(),
      links: z.array(assistantCardLinkSchema).optional(),
      model: z.string().nullable().optional(),
      effort: assistantEffortSchema.nullable().optional(),
      startedAt: z.string().nullable().optional(),
      finishedAt: z.string().nullable().optional(),
      stopRequested: z.boolean().optional(),
      updatedAt: z.string(),
    })
    .nullable(),
});
export type AssistantCardEvent = z.infer<typeof assistantCardEventSchema>;

// ------------------------------------------------------------ people routes

export const assistantInfoResponseSchema = z.object({
  /** Whether the signed-in person may talk to the assistant. */
  available: z.boolean(),
  assistant: z
    .object({
      userId: z.uuid(),
      name: z.string(),
      avatarUrl: z.string().nullable().optional(),
    })
    .nullable(),
  /** Whether the signed-in person may change the assistant's profile image. */
  canEditAvatar: z.boolean().optional(),
  /** Whether the signed-in person may rename the assistant. */
  canEditProfile: z.boolean().optional(),
  /** The model and effort the person's next requests use. */
  options: assistantOptionsSchema.optional(),
  /** The models this server offers (ids from ASSISTANT_MODELS). */
  models: z.array(assistantModelSchema).optional(),
  /** The person's chat with the assistant, once opened. */
  roomId: z.uuid().nullable(),
  /** The agent checked in within the last 2 minutes. */
  online: z.boolean(),
  lastSeenAt: z.string().nullable(),
  /** What the agent reported as wrong ("Claude is not signed in"), if anything. */
  problem: z.string().nullable(),
});
export type AssistantInfoResponse = z.infer<typeof assistantInfoResponseSchema>;

export const assistantAvatarResponseSchema = z.object({
  avatarUrl: z.string().nullable(),
});
export type AssistantAvatarResponse = z.infer<
  typeof assistantAvatarResponseSchema
>;

export const assistantOptionsRequestSchema = z.strictObject({
  model: assistantModelSchema.optional(),
  effort: assistantEffortSchema.optional(),
});
export type AssistantOptionsRequest = z.infer<
  typeof assistantOptionsRequestSchema
>;
export const assistantOptionsResponseSchema = z.object({
  options: assistantOptionsSchema,
});
export type AssistantOptionsResponse = z.infer<
  typeof assistantOptionsResponseSchema
>;

export const assistantProfileRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(ASSISTANT_LIMITS.profileNameChars),
});
export type AssistantProfileRequest = z.infer<
  typeof assistantProfileRequestSchema
>;
export const assistantProfileResponseSchema = z.object({ name: z.string() });
export type AssistantProfileResponse = z.infer<
  typeof assistantProfileResponseSchema
>;

export const assistantConversationResponseSchema = z.object({
  roomId: z.uuid(),
});
export type AssistantConversationResponse = z.infer<
  typeof assistantConversationResponseSchema
>;

export const assistantCardListQuerySchema = z.strictObject({
  roomId: z.uuid(),
  /**
   * Every card back to this message (the oldest the chat has loaded), so
   * older replies keep their card; without it, the newest page.
   */
  fromSeq: z.coerce.number().int().min(1).optional(),
});
export const assistantCardListResponseSchema = z.object({
  cards: z.array(assistantCardSchema),
});
export type AssistantCardListResponse = z.infer<
  typeof assistantCardListResponseSchema
>;

export const assistantCardParamsSchema = z.strictObject({
  cardId: z.uuid(),
});
export const assistantCardResponseSchema = z.object({
  card: assistantCardSchema,
});
export type AssistantCardResponse = z.infer<typeof assistantCardResponseSchema>;

// ------------------------------------------------------------- agent routes

export const assistantInboxQuerySchema = z.strictObject({
  waitSeconds: z.coerce
    .number()
    .int()
    .min(0)
    .max(ASSISTANT_LIMITS.inboxMaxWaitSeconds)
    .default(0),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ASSISTANT_LIMITS.inboxMaxItems)
    .default(20),
});

export const assistantInboxAttachmentSchema = z.object({
  id: z.uuid(),
  kind: chatUploadKindSchema,
  name: z.string(),
  mimeType: z.string(),
  size: z.number().int(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
});

export const assistantInboxMessageSchema = z.object({
  kind: z.literal("message"),
  roomId: z.uuid(),
  seq: z.number().int(),
  sender: z.object({
    id: z.uuid(),
    name: z.string(),
    role: chatSenderRoleSchema,
    platformRoles: z.array(z.string()),
  }),
  body: z.string(),
  replyToSeq: z.number().int().nullable(),
  attachments: z.array(assistantInboxAttachmentSchema),
  sentAt: z.string(),
  /** The model and effort the person chose (absent from older LMSs). */
  options: assistantOptionsSchema.optional(),
});
export type AssistantInboxMessage = z.infer<typeof assistantInboxMessageSchema>;

export const assistantInboxStopSchema = z.object({
  kind: z.literal("stop"),
  roomId: z.uuid(),
  cardId: z.uuid(),
  requestedAt: z.string(),
});
export type AssistantInboxStop = z.infer<typeof assistantInboxStopSchema>;

export const assistantInboxResponseSchema = z.object({
  items: z.array(
    z.discriminatedUnion("kind", [
      assistantInboxMessageSchema,
      assistantInboxStopSchema,
    ]),
  ),
});
export type AssistantInboxResponse = z.infer<
  typeof assistantInboxResponseSchema
>;

export const assistantInboxAckRequestSchema = z.strictObject({
  messages: z
    .array(z.strictObject({ roomId: z.uuid(), seq: z.number().int().min(1) }))
    .max(200)
    .default([]),
  stops: z.array(z.uuid()).max(200).default([]),
});
export type AssistantInboxAckRequest = z.infer<
  typeof assistantInboxAckRequestSchema
>;

export const assistantHeartbeatRequestSchema = z.strictObject({
  version: z.string().trim().max(64).optional(),
  running: z.number().int().min(0).max(1000).default(0),
  queued: z.number().int().min(0).max(100_000).default(0),
  /** A problem people should know about ("Claude is not signed in"). */
  problem: z.string().trim().max(200).nullable().optional(),
});
export type AssistantHeartbeatRequest = z.infer<
  typeof assistantHeartbeatRequestSchema
>;

export const assistantCreateCardRequestSchema = z.strictObject({
  /** The agent's job id: repeating the call returns the same card. */
  id: z.uuid(),
  roomId: z.uuid(),
  requestSeq: z.number().int().min(1),
  kind: assistantCardKindSchema,
  title: z.string().trim().min(1).max(ASSISTANT_LIMITS.titleChars),
  steps: z
    .array(assistantCardStepSchema)
    .max(ASSISTANT_LIMITS.steps)
    .optional(),
  /** Starts the card as a streamed reply (usually empty at first). */
  text: z.string().max(ASSISTANT_LIMITS.replyChars).optional(),
});
export type AssistantCreateCardRequest = z.infer<
  typeof assistantCreateCardRequestSchema
>;

export const assistantUpdateCardRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(ASSISTANT_LIMITS.titleChars).optional(),
  state: assistantCardStateSchema.optional(),
  steps: z
    .array(assistantCardStepSchema)
    .max(ASSISTANT_LIMITS.steps)
    .optional(),
  links: z
    .array(assistantCardLinkSchema)
    .max(ASSISTANT_LIMITS.links)
    .optional(),
  /** The reply so far: the whole text each time, not a piece. */
  text: z.string().max(ASSISTANT_LIMITS.replyChars).optional(),
  /** Changes to the reply's blocks, applied in order. */
  ops: z
    .array(assistantReplyOpSchema)
    .max(ASSISTANT_LIMITS.replyOpsPerUpdate)
    .optional(),
  model: z.string().trim().min(1).max(80).optional(),
  effort: assistantEffortSchema.optional(),
});
export type AssistantUpdateCardRequest = z.infer<
  typeof assistantUpdateCardRequestSchema
>;

/** The agent only needs these back: no reply text or blocks (kept light). */
export const assistantCardBriefSchema = z.object({
  id: z.uuid(),
  messageSeq: z.number().int().nullable(),
  state: assistantCardStateSchema,
  version: z.number().int(),
  stopRequested: z.boolean(),
});
export const assistantUpdateCardResponseSchema = z.object({
  card: assistantCardBriefSchema,
});
export type AssistantUpdateCardResponse = z.infer<
  typeof assistantUpdateCardResponseSchema
>;

export const assistantRoomParamsSchema = z.strictObject({
  roomId: z.uuid(),
});
export const assistantUploadParamsSchema = z.strictObject({
  roomId: z.uuid(),
  uploadId: z.uuid(),
});

export const assistantSendRequestSchema = z.strictObject({
  clientId: z.uuid(),
  body: z.string().trim().min(1).max(CHAT_BODY_MAX_CHARS),
  replyToSeq: z.number().int().min(1).optional(),
  attachmentIds: z.array(z.uuid()).max(10).optional(),
});
export type AssistantSendRequest = z.infer<typeof assistantSendRequestSchema>;

export const assistantSendResponseSchema = z.object({
  seq: z.number().int(),
  duplicate: z.boolean(),
});
export type AssistantSendResponse = z.infer<typeof assistantSendResponseSchema>;

export const assistantUploadQuerySchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(1).max(120),
});
export const assistantUploadResponseSchema = z.object({
  uploadId: z.uuid(),
});
export type AssistantUploadResponse = z.infer<
  typeof assistantUploadResponseSchema
>;

export const assistantOkResponseSchema = z.object({ ok: z.literal(true) });
