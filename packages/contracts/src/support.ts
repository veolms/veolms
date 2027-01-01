import { z } from "zod";

import { orderFilterModeSchema } from "./commerce/order-filters.ts";
import { taskStatusSchema } from "./tasks.ts";

/**
 * Support: "Report a problem" and "Send feedback" from Help and feedback,
 * the learner's own list at /support, and the admin queue.
 */

export const supportTicketKinds = ["problem", "feedback"] as const;
export const supportTicketKindSchema = z.enum(supportTicketKinds);
export type SupportTicketKind = z.infer<typeof supportTicketKindSchema>;

export const supportProblemCategories = [
  "video",
  "access",
  "payment",
  "account",
  "bug",
  "other",
  // A comment, reply or question someone reported from Discussions.
  "post",
] as const;
export const supportFeedbackCategories = [
  "idea",
  "like",
  "confusing",
  "content",
] as const;
export const supportTicketCategorySchema = z.enum([
  ...supportProblemCategories,
  ...supportFeedbackCategories,
]);
export type SupportTicketCategory = z.infer<typeof supportTicketCategorySchema>;

export const supportProblemStatuses = [
  "open",
  "in_progress",
  "waiting",
  "resolved",
] as const;
export const supportFeedbackStatuses = ["new", "reviewed", "planned"] as const;
export const supportTicketStatusSchema = z.enum([
  ...supportProblemStatuses,
  ...supportFeedbackStatuses,
]);
export type SupportTicketStatus = z.infer<typeof supportTicketStatusSchema>;

/** Whether a category or status belongs to this kind of ticket. */
export function supportCategoryFitsKind(
  kind: SupportTicketKind,
  category: SupportTicketCategory,
): boolean {
  return kind === "problem"
    ? (supportProblemCategories as readonly string[]).includes(category)
    : (supportFeedbackCategories as readonly string[]).includes(category);
}

export function supportStatusFitsKind(
  kind: SupportTicketKind,
  status: SupportTicketStatus,
): boolean {
  return kind === "problem"
    ? (supportProblemStatuses as readonly string[]).includes(status)
    : (supportFeedbackStatuses as readonly string[]).includes(status);
}

export const SUPPORT_MESSAGE_MAX_LENGTH = 10_000;
export const SUPPORT_ATTACHMENTS_PER_MESSAGE = 10;
export const SUPPORT_ATTACHMENT_MAX_BYTES = 50_000_000;

export const supportTechnicalDetailsSchema = z.strictObject({
  browser: z.string().trim().max(120).optional(),
  os: z.string().trim().max(120).optional(),
  screen: z.string().trim().max(40).optional(),
  appVersion: z.string().trim().max(80).optional(),
  userAgent: z.string().trim().max(500).optional(),
});
export type SupportTechnicalDetails = z.infer<
  typeof supportTechnicalDetailsSchema
>;

/** An id somebody asks for: capitals are the same id, as the database reads it. */
const requestedIdSchema = z.uuid().toLowerCase();

const attachmentIdsSchema = z
  .array(z.uuid())
  .max(SUPPORT_ATTACHMENTS_PER_MESSAGE)
  .default([]);

/**
 * Whether `value` is a page of this site ("/courses/x?tab=1"): what a
 * ticket's "page it was reported from" may hold. Staff open it with one
 * click, so it must never lead elsewhere: not another site
 * ("https://…", "//host", or a backslash form of it), and not a script
 * ("javascript:…").
 */
export function isSitePath(value: string | null | undefined): value is string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return false;
  // Backslashes and control characters are rewritten by browsers' URL
  // parsers ("/" + backslash + "host" becomes "//host").
  if (value.includes(String.fromCharCode(92))) return false;
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code < 32 || code === 127) return false;
  }
  try {
    const base = "https://site.invalid";
    const url = new URL(value, base);
    return url.origin === base && !url.pathname.startsWith("//");
  } catch {
    return false;
  }
}

export const createSupportTicketRequestSchema = z
  .strictObject({
    kind: supportTicketKindSchema,
    category: supportTicketCategorySchema,
    /** Feedback only. */
    rating: z.number().int().min(1).max(5).nullable().optional(),
    content: z.string().trim().min(1).max(SUPPORT_MESSAGE_MAX_LENGTH),
    pagePath: z
      .string()
      .trim()
      .max(500)
      .refine(isSitePath, "The page must be a path on this site.")
      .nullable()
      .optional(),
    pageLabel: z.string().trim().max(200).nullable().optional(),
    courseId: z.uuid().nullable().optional(),
    technical: supportTechnicalDetailsSchema.nullable().optional(),
    contactAllowed: z.boolean().default(true),
    attachmentIds: attachmentIdsSchema,
  })
  .refine((body) => supportCategoryFitsKind(body.kind, body.category), {
    message: "This category does not belong to this kind of message.",
    path: ["category"],
  });
export type CreateSupportTicketRequest = z.input<
  typeof createSupportTicketRequestSchema
>;

/** The report or feedback just created: where to open it, and its number. */
export const createSupportTicketResponseSchema = z.strictObject({
  id: z.uuid(),
  number: z.number().int(),
  /** Files that were no longer there, so did not go with it. */
  leftOutAttachmentIds: z.array(z.uuid()).optional(),
});
export type CreateSupportTicketResponse = z.infer<
  typeof createSupportTicketResponseSchema
>;

/** Most reports one row of the list can stand for. */
export const SUPPORT_MAX_REPEATS = 500;

export const createSupportMessageRequestSchema = z.strictObject({
  content: z.string().trim().min(1).max(SUPPORT_MESSAGE_MAX_LENGTH),
  attachmentIds: attachmentIdsSchema,
  /** Staff only: a note the learner never sees. */
  internal: z.boolean().default(false),
  /** Staff only: change the status in the same step. */
  status: supportTicketStatusSchema.optional(),
  /**
   * With `status`: the other reports of the same row (`repeats`), which get
   * that status too. The message stands in this one alone.
   */
  repeatIds: z.array(requestedIdSchema).max(SUPPORT_MAX_REPEATS).optional(),
  /**
   * With `status`: what the writer saw. When it is no longer so, nothing is
   * sent or changed (409).
   */
  seen: z.strictObject({ status: supportTicketStatusSchema }).optional(),
});
export type CreateSupportMessageRequest = z.input<
  typeof createSupportMessageRequestSchema
>;

/** How urgent the team thinks it is. None until someone sets it. */
export const supportPriorities = ["low", "medium", "high", "urgent"] as const;
export const supportPrioritySchema = z.enum(supportPriorities);
export type SupportPriority = z.infer<typeof supportPrioritySchema>;

/**
 * Staff change a report or feedback: its status, who works on it, its
 * priority or its category. At least one, any together.
 */
export const updateSupportTicketRequestSchema = z
  .strictObject({
    status: supportTicketStatusSchema.optional(),
    /** A member of the support team, or null to unassign. */
    assigneeId: requestedIdSchema.nullable().optional(),
    priority: supportPrioritySchema.nullable().optional(),
    category: supportTicketCategorySchema.optional(),
    /** The other reports of the same row (`repeats`), changed with this one. */
    repeatIds: z.array(requestedIdSchema).max(SUPPORT_MAX_REPEATS).optional(),
    /**
     * What the list showed before this change. When one of these is no longer
     * so, nothing changes (409): an old list never undoes newer work.
     */
    seen: z
      .strictObject({
        status: supportTicketStatusSchema.optional(),
        assigneeId: requestedIdSchema.nullable().optional(),
        priority: supportPrioritySchema.nullable().optional(),
        category: supportTicketCategorySchema.optional(),
      })
      .optional(),
    /** Puts back what was just changed: nobody is told a second time. */
    undo: z.literal(true).optional(),
  })
  .refine(
    (body) =>
      body.status !== undefined ||
      body.assigneeId !== undefined ||
      body.priority !== undefined ||
      body.category !== undefined,
    { message: "Nothing to change." },
  );
/** The values of a report that the team changes. */
export type SupportTicketValues = NonNullable<
  z.infer<typeof updateSupportTicketRequestSchema>["seen"]
>;
export type UpdateSupportTicketRequest = z.infer<
  typeof updateSupportTicketRequestSchema
>;

/** A staff message rewritten: a note by its author or an admin, a reply by its author. */
export const updateSupportMessageRequestSchema = z.strictObject({
  content: z.string().trim().min(1).max(SUPPORT_MESSAGE_MAX_LENGTH),
});
export type UpdateSupportMessageRequest = z.infer<
  typeof updateSupportMessageRequestSchema
>;

export const pinSupportNoteRequestSchema = z.strictObject({
  pinned: z.boolean(),
});
export type PinSupportNoteRequest = z.infer<typeof pinSupportNoteRequestSchema>;

export const supportTicketParamsSchema = z.object({
  ticketId: requestedIdSchema,
});
export const supportMessageParamsSchema = z.object({
  ticketId: requestedIdSchema,
  messageId: requestedIdSchema,
});
export const supportNoteParamsSchema = supportMessageParamsSchema;

/** `as=staff`: open it as the team, even a ticket the viewer sent themself. */
export const supportTicketViewQuerySchema = z.object({
  as: z.enum(["staff"]).optional(),
});
export type SupportTicketViewQuery = z.infer<
  typeof supportTicketViewQuerySchema
>;
export const supportAttachmentParamsSchema = z.object({
  attachmentId: z.uuid(),
});

export const supportAttachmentSchema = z.strictObject({
  id: z.uuid(),
  fileName: z.string(),
  mimeType: z.string(),
  fileSize: z.number().int().nonnegative(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  /** Served by the API to the ticket's owner and support staff only. */
  url: z.string(),
});
export type SupportAttachment = z.infer<typeof supportAttachmentSchema>;

export const supportPersonSchema = z.strictObject({
  id: z.uuid().nullable(),
  name: z.string(),
  username: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});
export type SupportPerson = z.infer<typeof supportPersonSchema>;

export const supportMessageSchema = z.strictObject({
  id: z.uuid(),
  authorRole: z.enum(["user", "staff"]),
  author: supportPersonSchema,
  internal: z.boolean(),
  content: z.string(),
  createdAt: z.string(),
  /** When a staff message (note or reply) was last edited; null when never. */
  editedAt: z.string().nullable(),
  /** A deleted staff reply stays as a placeholder: empty content, no files. */
  deletedAt: z.string().nullable(),
  /** Internal notes only: pinned to the top of the Activity log. */
  pinned: z.boolean(),
  attachments: z.array(supportAttachmentSchema),
});
export type SupportMessage = z.infer<typeof supportMessageSchema>;

export const supportEventTypes = [
  "assigned",
  "unassigned",
  "status_changed",
  "priority_changed",
  "category_changed",
  "note_pinned",
  "note_unpinned",
  "note_deleted",
  "developer_task_made",
] as const;
export const supportEventTypeSchema = z.enum(supportEventTypes);
export type SupportEventType = z.infer<typeof supportEventTypeSchema>;

/** Something the team did to a ticket, in its Activity log. */
export const supportEventSchema = z.strictObject({
  id: z.uuid(),
  type: supportEventTypeSchema,
  actor: supportPersonSchema,
  createdAt: z.string(),
  /** For a status, priority or category change: the values before and after. */
  from: z.string().nullable(),
  to: z.string().nullable(),
  /** For an assignment: who it went to. */
  assignee: supportPersonSchema.nullable(),
  /** For a note pinned, unpinned or deleted. */
  messageId: z.uuid().nullable(),
});
export type SupportEvent = z.infer<typeof supportEventSchema>;

/** Someone who can work on reports, for the assignee picker. */
export const supportTeamMemberSchema = supportPersonSchema.extend({
  id: z.uuid(),
  roleLabel: z.string(),
  /** Reports and feedback assigned to them that are not done. */
  openReports: z.number().int().nonnegative(),
  openFeedback: z.number().int().nonnegative(),
});
export type SupportTeamMember = z.infer<typeof supportTeamMemberSchema>;

export const supportTeamResponseSchema = z.strictObject({
  members: z.array(supportTeamMemberSchema),
});
export type SupportTeamResponse = z.infer<typeof supportTeamResponseSchema>;

/** The developer task made from a ticket. */
export const supportDeveloperTaskSchema = z.strictObject({
  status: taskStatusSchema,
  /** Null for who may not open the task: they only see that there is one. */
  title: z.string().nullable(),
  path: z.string().nullable(),
});
export type SupportDeveloperTask = z.infer<typeof supportDeveloperTaskSchema>;

/** What only the team sees about a ticket. */
export const supportTicketStaffSchema = z.strictObject({
  assignee: supportPersonSchema.nullable(),
  assignedAt: z.string().nullable(),
  priority: supportPrioritySchema.nullable(),
  events: z.array(supportEventSchema),
  /** Whether the viewer may edit and delete any note, not only their own. */
  canModerateNotes: z.boolean(),
  /**
   * The same error, sent again by the video player: every report that changes
   * with this one, itself too, the newest first. Empty when it stands alone;
   * only a server older than the page leaves it out.
   */
  repeats: z
    .array(z.strictObject({ id: z.uuid(), number: z.number().int() }))
    .optional(),
  /** Null: none was made. Left out by a server that cannot make one. */
  developerTask: supportDeveloperTaskSchema.nullable().optional(),
});
export type SupportTicketStaff = z.infer<typeof supportTicketStaffSchema>;

export const supportTicketSummarySchema = z.strictObject({
  id: z.uuid(),
  number: z.number().int(),
  kind: supportTicketKindSchema,
  category: supportTicketCategorySchema,
  rating: z.number().int().nullable(),
  status: supportTicketStatusSchema,
  title: z.string(),
  pageLabel: z.string().nullable(),
  createdAt: z.string(),
  lastMessageAt: z.string(),
  /** Something new for whoever is looking: a reply for the learner, a new message for staff. */
  unread: z.boolean(),
  replyCount: z.number().int().nonnegative(),
  attachmentCount: z.number().int().nonnegative(),
});
export type SupportTicketSummary = z.infer<typeof supportTicketSummarySchema>;

/** Staff lists also show who sent it. */
export const supportAdminTicketSummarySchema =
  supportTicketSummarySchema.extend({
    requester: supportPersonSchema.extend({ email: z.string().nullable() }),
    contactAllowed: z.boolean(),
    snippet: z.string(),
    assignee: supportPersonSchema.nullable(),
    priority: supportPrioritySchema.nullable(),
    /**
     * The same error, sent again by the video player: every report this row
     * stands for, the newest (this one) first. Empty for any other row; only
     * a server older than the page leaves it out, minutes long in a release.
     */
    repeats: z
      .array(z.strictObject({ id: z.uuid(), number: z.number().int() }))
      .optional(),
  });
export type SupportAdminTicketSummary = z.infer<
  typeof supportAdminTicketSummarySchema
>;

export const supportTicketDetailSchema = supportTicketSummarySchema.extend({
  content: z.string(),
  pagePath: z.string().nullable(),
  courseId: z.uuid().nullable(),
  technical: supportTechnicalDetailsSchema.nullable(),
  contactAllowed: z.boolean(),
  resolvedAt: z.string().nullable(),
  attachments: z.array(supportAttachmentSchema),
  messages: z.array(supportMessageSchema),
  requester: supportPersonSchema.extend({ email: z.string().nullable() }),
  /** Whether the viewer is answering as support staff. */
  viewerIsStaff: z.boolean(),
  /** For the team only; null for the learner. */
  staff: supportTicketStaffSchema.nullable(),
});
export type SupportTicketDetail = z.infer<typeof supportTicketDetailSchema>;

export const updateSupportTicketResponseSchema =
  supportTicketDetailSchema.extend({
    /** This change finished it, and its sender got a message saying so. */
    senderTold: z.boolean(),
  });
export type UpdateSupportTicketResponse = z.infer<
  typeof updateSupportTicketResponseSchema
>;

export const supportTicketListResponseSchema = z.strictObject({
  tickets: z.array(supportTicketSummarySchema),
});
export type SupportTicketListResponse = z.infer<
  typeof supportTicketListResponseSchema
>;

/** Several values of one filter, separated by commas. */
const commaList = <Item extends z.ZodType<unknown, string>>(item: Item) =>
  z
    .string()
    .max(4_000)
    .transform((value) =>
      value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    )
    .pipe(z.array(item).min(1));

/** The longest search in Support and Feedback. */
export const SUPPORT_SEARCH_MAX = 200;

/** "me", "none" (unassigned) or a team member's id. */
const supportAssigneeFilterSchema = z.union([z.enum(["me", "none"]), z.uuid()]);

export const supportAdminListQuerySchema = z.object({
  kind: supportTicketKindSchema,
  /**
   * Several values at once: only what has one of them or, with the mode
   * "exclude", everything else. The single fields below still work.
   */
  statuses: commaList(supportTicketStatusSchema).optional(),
  statusMode: orderFilterModeSchema.optional(),
  categories: commaList(supportTicketCategorySchema).optional(),
  categoryMode: orderFilterModeSchema.optional(),
  ratings: commaList(
    z.enum(["1", "2", "3", "4", "5"]).transform(Number),
  ).optional(),
  ratingMode: orderFilterModeSchema.optional(),
  assignees: commaList(supportAssigneeFilterSchema).optional(),
  assigneeMode: orderFilterModeSchema.optional(),
  status: supportTicketStatusSchema.optional(),
  category: supportTicketCategorySchema.optional(),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  assignee: supportAssigneeFilterSchema.optional(),
  /** Leave out what is done (resolved reports). */
  active: z.stringbool().optional(),
  search: z.string().trim().max(SUPPORT_SEARCH_MAX).optional(),
  sort: z.enum(["newest", "oldest"]).default("newest"),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type SupportAdminListQuery = z.infer<typeof supportAdminListQuerySchema>;
export type SupportAdminListQueryInput = z.input<
  typeof supportAdminListQuerySchema
>;

export const supportAdminListResponseSchema = z.strictObject({
  tickets: z.array(supportAdminTicketSummarySchema),
  nextCursor: z.string().nullable(),
  /** Reports that match, each repeat counted. */
  totalCount: z.number().int().nonnegative(),
  /** Rows after this page; only a server older than the page leaves it out. */
  moreRows: z.number().int().nonnegative().optional(),
});
export type SupportAdminListResponse = z.infer<
  typeof supportAdminListResponseSchema
>;

export const supportAdminStatsResponseSchema = z.strictObject({
  problems: z.strictObject({
    open: z.number().int(),
    in_progress: z.number().int(),
    waiting: z.number().int(),
    resolved: z.number().int(),
    unread: z.number().int(),
    /** Not resolved and assigned to the viewer. */
    assignedToMe: z.number().int(),
  }),
  feedback: z.strictObject({
    new: z.number().int(),
    reviewed: z.number().int(),
    planned: z.number().int(),
    total: z.number().int(),
    averageRating: z.number().nullable(),
    ratings: z.array(z.number().int()).length(5),
    idea: z.number().int(),
    like: z.number().int(),
    confusing: z.number().int(),
    content: z.number().int(),
    contactable: z.number().int(),
    assignedToMe: z.number().int(),
  }),
});
export type SupportAdminStatsResponse = z.infer<
  typeof supportAdminStatsResponseSchema
>;

export const supportUnreadResponseSchema = z.strictObject({
  unread: z.number().int().nonnegative(),
});
export type SupportUnreadResponse = z.infer<typeof supportUnreadResponseSchema>;

/**
 * Auto-assign: who new tickets of each category go to. Its backup takes them
 * while none of its people can (away, or no longer on the support team). With
 * nobody set, or nobody there, a ticket stays unassigned.
 */
export const supportRoutesResponseSchema = z.strictObject({
  routes: z.array(
    z.strictObject({
      category: supportTicketCategorySchema,
      userIds: z.array(z.uuid()),
      backupId: z.uuid().optional(),
    }),
  ),
  /** Who is away; left out when nobody is. */
  awayIds: z.array(z.uuid()).optional(),
});
export type SupportRoutesResponse = z.infer<typeof supportRoutesResponseSchema>;

export const supportRouteParamsSchema = z.object({
  category: supportTicketCategorySchema,
});

/** An empty list clears the category; without `backupId` that one stays. */
export const updateSupportRouteRequestSchema = z.strictObject({
  userIds: z.array(z.uuid()).max(20),
  backupId: z.uuid().nullable().optional(),
  /** Who was set when this was picked: refused when it changed meanwhile. */
  seen: z
    .strictObject({
      userIds: z.array(z.uuid()).max(20),
      backupId: z.uuid().nullable(),
    })
    .optional(),
});
export type UpdateSupportRouteRequest = z.infer<
  typeof updateSupportRouteRequestSchema
>;

export const supportAwayParamsSchema = z.object({ userId: z.uuid() });
export const updateSupportAwayRequestSchema = z.strictObject({
  away: z.boolean(),
});
export type UpdateSupportAwayRequest = z.infer<
  typeof updateSupportAwayRequestSchema
>;
