import { z } from "zod";

/**
 * Tasks: the team's own task management (TASK_MODULE_PLAN.md). A task is its
 * own record; a chat message is one way it starts and one place it shows.
 *
 * Numbers (ids) are strings: they are bigint in the database.
 */

/** `review`: finished, and waiting for somebody to test it by hand. */
export const taskStatuses = ["todo", "doing", "review", "done"] as const;
export const taskStatusSchema = z.enum(taskStatuses);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

export const taskPriorities = ["low", "medium", "high", "urgent"] as const;
export const taskPrioritySchema = z.enum(taskPriorities);
export type TaskPriority = z.infer<typeof taskPrioritySchema>;

/**
 * What kind of work a task is. The Veo Agent sorts new tasks into one;
 * lists filter by it. Null: not sorted.
 */
export const taskCategories = [
  "course",
  "video",
  "content",
  "bug",
  "payments",
  "marketing",
  "operations",
  "other",
] as const;
export const taskCategorySchema = z.enum(taskCategories);
export type TaskCategory = z.infer<typeof taskCategorySchema>;

/** `chat`: made from a chat message; `manual`: made in the Tasks module. */
export const taskSourceKindSchema = z.enum(["manual", "chat"]);
export type TaskSourceKind = z.infer<typeof taskSourceKindSchema>;

export const TASK_TITLE_MAX_CHARS = 200;
export const TASK_DESCRIPTION_MAX_LENGTH = 10_000;
export const TASK_COMMENT_MAX_LENGTH = 10_000;
export const TASK_ATTACHMENTS_PER_MESSAGE = 10;
export const TASK_ATTACHMENT_MAX_BYTES = 50_000_000;
export const TASKS_PAGE_SIZE = 30;
/** A task is "stuck" when it has sat in Doing this many days. */
export const TASK_STUCK_DAYS = 3;

const taskTitleSchema = z.string().trim().min(1).max(TASK_TITLE_MAX_CHARS);
/** A day, as `yyyy-mm-dd` (India's calendar day). */
const taskDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const taskIdSchema = z.string().regex(/^\d{1,18}$/);
const cursorSchema = z.string().min(1).max(200);

export const taskPersonSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
  username: z.string().nullable().optional(),
});
export type TaskPerson = z.infer<typeof taskPersonSchema>;

export const taskParamsSchema = z.strictObject({ taskId: taskIdSchema });
export const taskCommentParamsSchema = z.strictObject({
  taskId: taskIdSchema,
  commentId: z.uuid(),
});

/** Where the task came from: the chat message, while it still exists. */
export const taskSourceSchema = z.object({
  kind: taskSourceKindSchema,
  roomId: z.uuid().nullable(),
  /** The message's number in that chat. */
  seq: z.number().int().nullable(),
  /** The chat's name, or null when the viewer is not in it. */
  roomTitle: z.string().nullable(),
});
export type TaskSource = z.infer<typeof taskSourceSchema>;

export const taskAttachmentParamsSchema = z.strictObject({
  attachmentId: z.uuid(),
});

export const taskAttachmentSchema = z.object({
  id: z.uuid(),
  kind: z.string(),
  name: z.string(),
  mimeType: z.string(),
  size: z.number().int(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  url: z.string(),
});
export type TaskAttachment = z.infer<typeof taskAttachmentSchema>;

/** One task as a list row and the side panel's header show it. */
export const taskSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  status: taskStatusSchema,
  priority: taskPrioritySchema,
  category: taskCategorySchema.nullable(),
  dueOn: taskDaySchema.nullable(),
  statusChangedAt: z.string(),
  lastActivityAt: z.string(),
  createdAt: z.string(),
  assignee: taskPersonSchema.nullable(),
  createdBy: taskPersonSchema.nullable(),
  assignedBy: taskPersonSchema.nullable(),
  forwardedBy: taskPersonSchema.nullable(),
  /** Sat in Doing for TASK_STUCK_DAYS or more. */
  stuck: z.boolean(),
  /** Open and past its day. */
  overdue: z.boolean(),
  source: taskSourceSchema,
  commentCount: z.number().int(),
  attachmentCount: z.number().int(),
});
export type TaskSummary = z.infer<typeof taskSummarySchema>;

/** What happened to a task, as the timeline shows it. */
export const taskEventKindSchema = z.enum([
  "created",
  "assigned",
  "status",
  "title",
  "due",
  "forwarded",
  "priority",
  "description",
  "comment",
  "attachment",
]);
export type TaskEventKind = z.infer<typeof taskEventKindSchema>;
export const taskEventSchema = z.object({
  id: z.string(),
  kind: taskEventKindSchema,
  actor: taskPersonSchema.nullable(),
  /** Status words, a person's name, a title or a day. */
  from: z.string().nullable(),
  to: z.string().nullable(),
  at: z.string(),
});
export type TaskEvent = z.infer<typeof taskEventSchema>;

export const taskCommentSchema = z.object({
  id: z.uuid(),
  author: taskPersonSchema.nullable(),
  content: z.string(),
  createdAt: z.string(),
  editedAt: z.string().nullable(),
  attachments: z.array(taskAttachmentSchema),
  /** The viewer may edit or delete it (its author, or a task manager). */
  canChange: z.boolean(),
});
export type TaskComment = z.infer<typeof taskCommentSchema>;

const taskChangeIdSchema = z.string().regex(/^\d{1,18}$/);

/** What a change or a Forward wrote over, and its id: all an Undo needs. */
export const taskSavedChangeSchema = z.object({
  id: taskChangeIdSchema,
  before: z.object({
    status: taskStatusSchema.optional(),
    priority: taskPrioritySchema.optional(),
    dueOn: taskDaySchema.nullable().optional(),
    assigneeId: z.uuid().nullable().optional(),
  }),
});
export type TaskSavedChange = z.infer<typeof taskSavedChangeSchema>;

/** The support ticket a task was made from. */
export const taskSupportTicketSchema = z.object({
  number: z.number().int(),
  path: z.string(),
});
export type TaskSupportTicket = z.infer<typeof taskSupportTicketSchema>;

export const taskDetailResponseSchema = z.object({
  task: taskSummarySchema,
  description: z.string(),
  attachments: z.array(taskAttachmentSchema),
  comments: z.array(taskCommentSchema),
  events: z.array(taskEventSchema),
  /** The viewer may change its status, day, title, priority and text. */
  canChange: z.boolean(),
  /** The viewer may forward it (a task manager, or its assignee or maker). */
  canForward: z.boolean(),
  /** The viewer may give it to anyone and change any task (`tasks.manage`). */
  canManage: z.boolean(),
  /** Only in the answer to a change or a Forward that changed something. */
  change: taskSavedChangeSchema.optional(),
  /** Only for who may open the ticket. */
  supportTicket: taskSupportTicketSchema.optional(),
});
export type TaskDetailResponse = z.infer<typeof taskDetailResponseSchema>;

/** Make a task in the module, or from a chat message (`source`). */
export const taskCreateRequestSchema = z.strictObject({
  title: taskTitleSchema,
  description: z.string().max(TASK_DESCRIPTION_MAX_LENGTH).optional(),
  /** Left out: the maker. Null: nobody. */
  assigneeId: z.uuid().nullable().optional(),
  dueOn: taskDaySchema.nullable().optional(),
  priority: taskPrioritySchema.optional(),
  category: taskCategorySchema.nullable().optional(),
  /** Files uploaded first (POST /tasks/attachments), claimed by this task. */
  attachmentIds: z.array(z.uuid()).max(TASK_ATTACHMENTS_PER_MESSAGE).optional(),
});
export type TaskCreateRequest = z.infer<typeof taskCreateRequestSchema>;

/** Make a task from a chat message: its text and files come with it. */
export const taskFromMessageRequestSchema = z.strictObject({
  roomId: z.uuid(),
  seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  /** Left out: the message's text (a message with only files needs one). */
  title: taskTitleSchema.optional(),
  /** Left out: the other person in a 2-person chat, else the maker. */
  assigneeId: z.uuid().nullable().optional(),
  dueOn: taskDaySchema.nullable().optional(),
  priority: taskPrioritySchema.optional(),
  category: taskCategorySchema.nullable().optional(),
});
export type TaskFromMessageRequest = z.infer<
  typeof taskFromMessageRequestSchema
>;

export const taskUpdateRequestSchema = z
  .strictObject({
    status: taskStatusSchema.optional(),
    title: taskTitleSchema.optional(),
    description: z.string().max(TASK_DESCRIPTION_MAX_LENGTH).optional(),
    dueOn: taskDaySchema.nullable().optional(),
    priority: taskPrioritySchema.optional(),
    category: taskCategorySchema.nullable().optional(),
    /** Task managers only; everyone else forwards. */
    assigneeId: z.uuid().nullable().optional(),
    /** Undo: the id of the change taken back; 409 if a newer one stands. */
    undoes: taskChangeIdSchema.optional(),
  })
  .refine(
    (body) => Object.keys(body).some((key) => key !== "undoes"),
    "Nothing to change",
  );
export type TaskUpdateRequest = z.infer<typeof taskUpdateRequestSchema>;

/** Forward a task: it moves to this person, the previous assignee tracks it. */
export const taskForwardRequestSchema = z.strictObject({
  assigneeId: z.uuid(),
  /** A line for the new assignee, kept in the timeline. */
  note: z.string().trim().max(500).optional(),
  undoes: taskChangeIdSchema.optional(),
});
export type TaskForwardRequest = z.infer<typeof taskForwardRequestSchema>;

export const taskCommentRequestSchema = z.strictObject({
  content: z.string().trim().min(1).max(TASK_COMMENT_MAX_LENGTH),
  attachmentIds: z.array(z.uuid()).max(TASK_ATTACHMENTS_PER_MESSAGE).optional(),
});
export type TaskCommentRequest = z.infer<typeof taskCommentRequestSchema>;
export const taskCommentEditRequestSchema = z.strictObject({
  content: z.string().trim().min(1).max(TASK_COMMENT_MAX_LENGTH),
});

/**
 * - `mine`: tasks you own.
 * - `given`: tasks you made or forwarded that someone else owns now.
 * - `team`: every task (`tasks.read`).
 */
export const taskScopeSchema = z.enum(["mine", "given", "team"]);
export type TaskScope = z.infer<typeof taskScopeSchema>;

/** What a list's Status filter can hold: the four states and the two flags. */
export const taskStatusFilters = [...taskStatuses, "overdue", "stuck"] as const;
export type TaskStatusFilter = (typeof taskStatusFilters)[number];

/** Words with a comma between: "todo,doing". */
const wordList = (words: readonly string[]) =>
  z
    .string()
    .max(100)
    .refine(
      (value) => value.split(",").every((word) => words.includes(word)),
      "Not a choice",
    );

export const taskListQuerySchema = z.strictObject({
  scope: taskScopeSchema.default("mine"),
  /**
   * Left out: every status. Several choices show a task matching any of them.
   * "open": everything not Done.
   */
  status: wordList([...taskStatusFilters, "open"]).optional(),
  /** "1": all but the chosen statuses. */
  exceptStatus: z.enum(["1"]).optional(),
  /** A person's id, "me" or "none" (unassigned). Team scope only. */
  assignee: z.union([z.literal("me"), z.literal("none"), z.uuid()]).optional(),
  creator: z.uuid().optional(),
  /** One or several. */
  priority: wordList(taskPriorities).optional(),
  /** "1": all but the chosen priorities. */
  exceptPriority: z.enum(["1"]).optional(),
  category: taskCategorySchema.optional(),
  /** Only tasks made from this chat. */
  roomId: z.uuid().optional(),
  /** "1": only open tasks past their day. */
  overdue: z.enum(["1"]).optional(),
  /** "1": only tasks stuck in Doing. */
  stuck: z.enum(["1"]).optional(),
  /** Matches a number (#42), the title or the text. */
  search: z.string().trim().max(200).optional(),
  sort: z.enum(["newest", "oldest", "due", "priority"]).default("newest"),
  cursor: cursorSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(TASKS_PAGE_SIZE),
});
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;
export const taskListItemSchema = taskSummarySchema.extend({
  /** As `canChange` of the detail answer: the row's fields can be changed. */
  canChange: z.boolean(),
});
export type TaskListItem = z.infer<typeof taskListItemSchema>;
export const taskListResponseSchema = z.object({
  items: z.array(taskListItemSchema),
  /** How many tasks match, on every page. */
  total: z.number().int(),
  nextCursor: z.string().nullable(),
});
export type TaskListResponse = z.infer<typeof taskListResponseSchema>;

/** The counts on the chips and the team overview. */
export const taskStatsQuerySchema = z.strictObject({
  scope: taskScopeSchema.default("mine"),
  /** Only the counts of this person ("none": nobody). Team scope only. */
  assignee: z.union([z.literal("none"), z.uuid()]).optional(),
  roomId: z.uuid().optional(),
});
export type TaskStatsQuery = z.infer<typeof taskStatsQuerySchema>;
export const taskStatsResponseSchema = z.object({
  todo: z.number().int(),
  doing: z.number().int(),
  review: z.number().int(),
  done: z.number().int(),
  overdue: z.number().int(),
  stuck: z.number().int(),
  /** Open tasks nobody has (team scope only). */
  nobody: z.number().int().optional(),
  /** Per person, over their open tasks (team scope only). */
  people: z
    .array(
      z.object({
        person: taskPersonSchema,
        todo: z.number().int(),
        doing: z.number().int(),
        review: z.number().int(),
        overdue: z.number().int(),
        stuck: z.number().int(),
      }),
    )
    .optional(),
});
export type TaskStatsResponse = z.infer<typeof taskStatsResponseSchema>;

export const taskTeamQuerySchema = z.strictObject({
  /** Part of a name. */
  search: z.string().trim().max(100).optional(),
});

/** The people a task can be given to or forwarded to. */
export const taskTeamResponseSchema = z.object({
  people: z.array(taskPersonSchema),
});
export type TaskTeamResponse = z.infer<typeof taskTeamResponseSchema>;
