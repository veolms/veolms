import { z } from "zod";

import {
  createSupportTicketRequestSchema,
  createSupportTicketResponseSchema,
  supportTicketCategorySchema,
  supportTicketKindSchema,
} from "./support.ts";
import {
  taskCategorySchema,
  taskPersonSchema,
  taskPrioritySchema,
} from "./tasks.ts";

/**
 * The Veo Agent: a chat member anyone talks to in plain words (a photo,
 * voice note, video or file comes with a caption) to make tasks and support
 * tickets. It decides with Jev (closed questions about the words, no
 * generated text), shows what it understood as a card,
 * and makes nothing until the person confirms.
 */

export const VEO_AGENT_LIMITS = {
  /** How long after confirming a person may still take it back. */
  undoMinutes: 10,
  /** Items it will split one message into. */
  itemsPerMessage: 5,
  titleMax: 200,
  textMax: 10_000,
  /** A message to a learner. */
  messageMax: 2_000,
} as const;

export const veoAgentCardKindSchema = z.enum([
  "task",
  "ticket",
  "ask",
  "message",
]);
export type VeoAgentCardKind = z.infer<typeof veoAgentCardKindSchema>;

export const veoAgentCardStateSchema = z.enum([
  "needs_input",
  "pending",
  "confirmed",
  "cancelled",
  "undone",
  "failed",
]);
export type VeoAgentCardState = z.infer<typeof veoAgentCardStateSchema>;

/** Something already open that looks like the same thing. */
export const veoAgentDuplicateSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** The page to open it. */
  path: z.string(),
});
export type VeoAgentDuplicate = z.infer<typeof veoAgentDuplicateSchema>;

export const veoAgentTaskDraftSchema = z.object({
  kind: z.literal("task"),
  title: z.string(),
  description: z.string(),
  /** Null: nobody (it is left unassigned). */
  assignee: taskPersonSchema.nullable(),
  category: taskCategorySchema,
  priority: taskPrioritySchema,
  dueOn: z.string().nullable(),
  attachmentCount: z.number().int(),
  /** Said when the agent was not sure; the person checks these. */
  unsure: z.array(z.enum(["category", "priority", "assignee", "dueOn"])),
  /**
   * Nobody was named, so it goes to the area's owner, or to the backup while
   * the owner is away. "nobody": neither is there.
   */
  assignedAs: z.enum(["owner", "backup", "nobody"]).optional(),
  duplicate: veoAgentDuplicateSchema.nullable(),
});
export type VeoAgentTaskDraft = z.infer<typeof veoAgentTaskDraftSchema>;

export const veoAgentTicketDraftSchema = z.object({
  kind: z.literal("ticket"),
  ticketKind: supportTicketKindSchema,
  category: supportTicketCategorySchema,
  title: z.string(),
  /** Written by the AI for long words; goes above them on the ticket. */
  summary: z.string().optional(),
  content: z.string(),
  attachmentCount: z.number().int(),
  /** The page they were on before, sent along. */
  pageLabel: z.string().optional(),
  unsure: z.array(z.enum(["category", "priority"])),
  duplicate: veoAgentDuplicateSchema.nullable(),
  /**
   * Team members only: the priority it decided and who would take it (and
   * why). A learner sees neither: the team sorts that out.
   */
  priority: taskPrioritySchema.nullable(),
  routing: z.object({ name: z.string(), reason: z.string() }).nullable(),
  /** The ticket the words are added to; absent when a new one is made. */
  target: z
    .object({
      number: z.number().int(),
      path: z.string(),
      /** It was resolved, and is open again once this is sent. */
      reopens: z.boolean(),
    })
    .optional(),
});
export type VeoAgentTicketDraft = z.infer<typeof veoAgentTicketDraftSchema>;

/** A message a team member sends a learner through the agent. */
export const veoAgentMessageDraftSchema = z.object({
  kind: z.literal("message"),
  to: taskPersonSchema,
  text: z.string(),
  /** The learner's ticket it is about: their reply goes there. */
  ticketId: z.uuid().nullable().optional(),
  /** Their open tickets to pick from; absent for who may not see them. */
  tickets: z
    .array(
      z.object({ id: z.uuid(), number: z.number().int(), title: z.string() }),
    )
    .optional(),
});
export type VeoAgentMessageDraft = z.infer<typeof veoAgentMessageDraftSchema>;

export const veoAgentDraftSchema = z.discriminatedUnion("kind", [
  veoAgentTaskDraftSchema,
  veoAgentTicketDraftSchema,
  veoAgentMessageDraftSchema,
]);
export type VeoAgentDraft = z.infer<typeof veoAgentDraftSchema>;

/** A short question with buttons: which person, which kind, and so on. */
export const veoAgentQuestionSchema = z.object({
  text: z.string(),
  options: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        hint: z.string().nullable(),
      }),
    )
    .max(8),
});
export type VeoAgentQuestion = z.infer<typeof veoAgentQuestionSchema>;

/** What was made, to link to it. */
export const veoAgentResultSchema = z.object({
  kind: z.enum(["task", "ticket"]),
  id: z.string(),
  /** The ticket's number, or the task's (#42). */
  number: z.number().int().nullable(),
  title: z.string(),
  path: z.string(),
  /** The names of files that could not go with a ticket; absent when all did. */
  leftOutFiles: z.array(z.string()).optional(),
});
export type VeoAgentResult = z.infer<typeof veoAgentResultSchema>;

export const veoAgentCardSchema = z.object({
  id: z.uuid(),
  roomId: z.uuid(),
  /** The person's message it came from. */
  sourceSeq: z.number().int(),
  /** The agent's own message that shows it. */
  messageSeq: z.number().int().nullable(),
  kind: veoAgentCardKindSchema,
  state: veoAgentCardStateSchema,
  draft: veoAgentDraftSchema.nullable(),
  question: veoAgentQuestionSchema.nullable(),
  result: veoAgentResultSchema.nullable(),
  /** A sentence saying what went wrong (state `failed`). */
  failure: z.string().nullable(),
  /** Until when Undo works (confirmed cards). */
  undoUntil: z.string().nullable(),
  version: z.number().int(),
  createdAt: z.string(),
  /** One of several cards made of one message, counted from 1. */
  group: z
    .object({ number: z.number().int(), of: z.number().int() })
    .optional(),
});
export type VeoAgentCard = z.infer<typeof veoAgentCardSchema>;

export const veoAgentSuggestionSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** Text put in the message box. */
  text: z.string(),
});

export const veoAgentInfoResponseSchema = z.object({
  available: z.boolean(),
  roomId: z.uuid().nullable(),
  /** Team members make tasks; everyone makes support tickets. */
  canMakeTasks: z.boolean(),
  /** The agent's AI (Decisions) is switched on and has its key. */
  ready: z.boolean(),
  suggestions: z.array(veoAgentSuggestionSchema),
  /** Its name and photo; null when not available. */
  agent: z
    .object({
      userId: z.uuid(),
      name: z.string(),
      avatarUrl: z.string().nullable(),
    })
    .nullable()
    .optional(),
  /** Whether the signed-in person may change its name and photo. */
  canEditProfile: z.boolean().optional(),
  /** Whether it drafts replies to support tickets for them. */
  canDraftReplies: z.boolean().optional(),
  /** They were told the team may read the chat; null: it may not (a team member's). */
  noticeSeen: z.boolean().nullable().optional(),
  /** A team member answers in its place now. */
  takenOver: z.object({ name: z.string().nullable() }).nullable().optional(),
});
export type VeoAgentInfoResponse = z.infer<typeof veoAgentInfoResponseSchema>;

export const veoAgentCardParamsSchema = z.strictObject({ cardId: z.uuid() });
export const veoAgentRoomQuerySchema = z.strictObject({ roomId: z.uuid() });
export const veoAgentCardListResponseSchema = z.object({
  cards: z.array(veoAgentCardSchema),
});
export const veoAgentCardResponseSchema = z.object({
  card: veoAgentCardSchema,
});
/** `noticeSeen`: the page has told them that the team may read here. */
export const veoAgentConversationRequestSchema = z
  .object({ noticeSeen: z.literal(true).optional() })
  .nullish();
export type VeoAgentConversationRequest = z.infer<
  typeof veoAgentConversationRequestSchema
>;
export const veoAgentConversationResponseSchema = z.object({
  roomId: z.uuid(),
});

/** The button the person pressed on a question. */
export const veoAgentAnswerRequestSchema = z.strictObject({
  optionId: z.string().min(1).max(100),
});
export type VeoAgentAnswerRequest = z.infer<typeof veoAgentAnswerRequestSchema>;

/** Edit before confirming: any of these. Null clears assignee / day. */
export const veoAgentEditRequestSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(VEO_AGENT_LIMITS.titleMax).optional(),
    description: z.string().max(VEO_AGENT_LIMITS.textMax).optional(),
    assigneeId: z.uuid().nullable().optional(),
    category: z
      .union([taskCategorySchema, supportTicketCategorySchema])
      .optional(),
    priority: taskPrioritySchema.optional(),
    dueOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    /** A message to a learner: the ticket it is about, or none. */
    ticketId: z.uuid().nullable().optional(),
    /** Not about the ticket it would be added to: something new. */
    newTicket: z.literal(true).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Nothing to change");
export type VeoAgentEditRequest = z.infer<typeof veoAgentEditRequestSchema>;

/** `version`: the card they saw. One that changed since is not made. */
export const veoAgentConfirmRequestSchema = z
  .object({ version: z.number().int().optional() })
  .nullish();
export type VeoAgentConfirmRequest = z.infer<
  typeof veoAgentConfirmRequestSchema
>;

/** A reply to a ticket for the team member to check, change and send. */
export const veoAgentTicketParamsSchema = z.strictObject({
  ticketId: z.uuid(),
});
export const veoAgentReplyDraftResponseSchema = z.object({ reply: z.string() });
export type VeoAgentReplyDraftResponse = z.infer<
  typeof veoAgentReplyDraftResponseSchema
>;

/** Who the person may give a task to, for the Edit card's picker. */
export const veoAgentPeopleQuerySchema = z.strictObject({
  search: z.string().trim().max(100).optional(),
});

/** The AI parts of the agent that have a switch of their own. */
export const VEO_AGENT_FEATURES = [
  "history",
  "ticket_matching",
  "help_answers",
  "written_tickets",
  "written_questions",
  "draft_replies",
  "correction_examples",
  "separate_problems",
] as const;
export const veoAgentFeatureIdSchema = z.enum(VEO_AGENT_FEATURES);
export type VeoAgentFeatureId = z.infer<typeof veoAgentFeatureIdSchema>;

/**
 * Who a part works for. `trial`: nobody sees it; what it would have done is
 * noted beside what the agent did.
 */
export const veoAgentFeatureModeSchema = z.enum([
  "off",
  "trial",
  "team",
  "all",
]);
export type VeoAgentFeatureMode = z.infer<typeof veoAgentFeatureModeSchema>;

export const veoAgentFeaturesResponseSchema = z.object({
  features: z.array(
    z.object({ id: veoAgentFeatureIdSchema, mode: veoAgentFeatureModeSchema }),
  ),
});
export type VeoAgentFeaturesResponse = z.infer<
  typeof veoAgentFeaturesResponseSchema
>;
export const veoAgentFeatureParamsSchema = z.strictObject({
  feature: veoAgentFeatureIdSchema,
});
export const veoAgentFeatureRequestSchema = z.strictObject({
  mode: veoAgentFeatureModeSchema,
});
export type VeoAgentFeatureRequest = z.infer<
  typeof veoAgentFeatureRequestSchema
>;

const helpTextSchema = z.string().trim().max(1_500);
/** An answer as it is sent: in English, and in Hindi and Hinglish if written. */
export const veoHelpAnswerTextSchema = z.strictObject({
  /** What people ask, in a few ways if that helps to find it. */
  question: z.string().trim().min(3).max(300),
  en: helpTextSchema.min(1),
  hi: helpTextSchema.min(1).nullable(),
  hinglish: helpTextSchema.min(1).nullable(),
});
export type VeoHelpAnswerText = z.infer<typeof veoHelpAnswerTextSchema>;

export const veoHelpAnswerSchema = z.object({
  id: z.uuid(),
  draft: veoHelpAnswerTextSchema,
  /** The agent sends it (the approved words, not the draft). */
  approved: z.boolean(),
  /** The draft differs from what was approved. */
  changed: z.boolean(),
  approvedBy: z.string().nullable(),
  approvedAt: z.string().nullable(),
  version: z.number().int(),
});
export type VeoHelpAnswer = z.infer<typeof veoHelpAnswerSchema>;
export const veoHelpAnswersResponseSchema = z.object({
  answers: z.array(veoHelpAnswerSchema),
});
export type VeoHelpAnswersResponse = z.infer<
  typeof veoHelpAnswersResponseSchema
>;
export const veoHelpAnswerParamsSchema = z.strictObject({ answerId: z.uuid() });
export const veoHelpAnswerSaveRequestSchema = z.strictObject({
  /** As it was read: refused when someone changed it since. */
  version: z.number().int(),
  draft: veoHelpAnswerTextSchema,
});
export type VeoHelpAnswerSaveRequest = z.infer<
  typeof veoHelpAnswerSaveRequestSchema
>;
export const veoHelpAnswerApproveRequestSchema = z.strictObject({
  version: z.number().int(),
});

/**
 * The support form for words the agent could not read: what it is filled
 * with, or the ticket that was sent from it already.
 */
export const veoAgentSupportPrefillSchema = z.object({
  content: z.string(),
  page: z.object({ path: z.string(), label: z.string() }).nullable(),
  /** The names of the files on the message: they go with the report. */
  files: z.array(z.string()),
  sent: z.object({ id: z.uuid(), number: z.number().int() }).nullable(),
});
export type VeoAgentSupportPrefill = z.infer<
  typeof veoAgentSupportPrefillSchema
>;
export const veoAgentSupportTicketRequestSchema = z.strictObject({
  ticket: createSupportTicketRequestSchema,
  /** Send the message's own files too. */
  withFiles: z.boolean(),
});
export type VeoAgentSupportTicketRequest = z.input<
  typeof veoAgentSupportTicketRequestSchema
>;
export const veoAgentSupportTicketResponseSchema =
  createSupportTicketResponseSchema.extend({
    /** The message's files that could not go with it, by name. */
    leftOutFiles: z.array(z.string()),
  });
export type VeoAgentSupportTicketResponse = z.infer<
  typeof veoAgentSupportTicketResponseSchema
>;

export type VeoAgentCardListResponse = z.infer<
  typeof veoAgentCardListResponseSchema
>;
export type VeoAgentCardResponse = z.infer<typeof veoAgentCardResponseSchema>;
