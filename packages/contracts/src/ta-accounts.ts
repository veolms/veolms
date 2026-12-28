import { z } from "zod";

import { teamMemberRoleSchema } from "./team.ts";

/**
 * TA (teacher assistant) accounts: a staff sign-in an admin makes for a
 * learner. Its one-time codes go to the learner's own account (its "main"
 * account) as a message in the academy's notices chat, never by email. Its
 * profile is the admin's to change. What it may do is its roles: "TA" by
 * default (published courses' learning space and answering discussions).
 */

export const TA_DISPLAY_NAME_MAX_LENGTH = 80;
/** Longest name an admin can give the notices chat (shown as its name). */
export const NOTICES_SENDER_NAME_MAX_LENGTH = 40;

export const taAccountStatusSchema = z.enum(["active", "suspended"]);
export type TaAccountStatus = z.infer<typeof taAccountStatusSchema>;

/** Whether the main account can receive a sign-in code right now. */
export const taMainAccountStateSchema = z.enum([
  /** Active: codes arrive in its chats. */
  "ok",
  /** Deleted (deactivated): no code can be sent until an admin relinks. */
  "deleted",
  /** Never linked, or unlinked by an admin. */
  "none",
]);
export type TaMainAccountState = z.infer<typeof taMainAccountStateSchema>;

const personSchema = z.strictObject({
  userId: z.string().uuid(),
  username: z.string(),
  displayName: z.string(),
  email: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});
export type TaPerson = z.infer<typeof personSchema>;

export const taAccountSchema = z.strictObject({
  userId: z.string().uuid(),
  username: z.string(),
  displayName: z.string(),
  email: z.string(),
  avatarUrl: z.string().nullable(),
  /** Its badge on posts and messages ("TA" unless an admin changed it). */
  title: z.string().nullable(),
  status: taAccountStatusSchema,
  main: personSchema.nullable(),
  mainState: taMainAccountStateSchema,
  /** Every team role the account holds ("TA" among them while it has it). */
  roles: z.array(teamMemberRoleSchema),
  /** True while it holds a role beyond TA: two-step sign-in then applies. */
  hasExtraRoles: z.boolean(),
  lastSignInAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type TaAccount = z.infer<typeof taAccountSchema>;

export const taAccountListResponseSchema = z.strictObject({
  accounts: z.array(taAccountSchema),
});
export type TaAccountListResponse = z.infer<typeof taAccountListResponseSchema>;

export const taAccountResponseSchema = z.strictObject({
  account: taAccountSchema,
});
export type TaAccountResponse = z.infer<typeof taAccountResponseSchema>;

/** The TA account linked to a learner, if any (the student page's chip). */
export const taAccountOfMainResponseSchema = z.strictObject({
  account: taAccountSchema.nullable(),
  /** What the "Make TA" form suggests as the TA's email. */
  suggestedEmail: z.string().nullable(),
});
export type TaAccountOfMainResponse = z.infer<
  typeof taAccountOfMainResponseSchema
>;

export const taAccountParamsSchema = z.object({
  userId: z.string().uuid(),
});
export const taMainParamsSchema = z.object({
  mainUserId: z.string().uuid(),
});

const taEmailSchema = z.string().trim().toLowerCase().email().max(254);

export const createTaAccountRequestSchema = z.strictObject({
  /** The learner whose chats get the codes. */
  mainUserId: z.string().uuid(),
  email: taEmailSchema,
  /** Defaults to the learner's own name. */
  displayName: z
    .string()
    .trim()
    .min(1)
    .max(TA_DISPLAY_NAME_MAX_LENGTH)
    .optional(),
  /** Team roles beyond "TA" (it is always given). */
  extraRoleIds: z.array(z.string().uuid()).max(50).default([]),
});
export type CreateTaAccountRequest = z.input<
  typeof createTaAccountRequestSchema
>;

export const updateTaAccountRequestSchema = z
  .strictObject({
    displayName: z.string().trim().min(1).max(TA_DISPLAY_NAME_MAX_LENGTH),
    /** Copies the main account's current name and picture again. */
    refreshFromMain: z.literal(true),
    /** Another learner's chats get the codes from now on. */
    mainUserId: z.string().uuid(),
    status: taAccountStatusSchema,
  })
  .partial();
export type UpdateTaAccountRequest = z.infer<
  typeof updateTaAccountRequestSchema
>;

// --- Activity (audit) ---

export const taActivityActionSchema = z.enum([
  "ta.created",
  "ta.updated",
  "ta.relinked",
  "ta.suspended",
  "ta.resumed",
  "ta.removed",
  "ta.roles_changed",
  "sign_in.admin_requested",
  "sign_in.code_sent",
  "sign_in.code_refused",
  "sign_in.succeeded",
  "sign_in.failed",
  "sign_in.blocked_provider",
  "discussion.thread_created",
  "discussion.reply_created",
  "discussion.reply_updated",
  "discussion.reply_deleted",
  "discussion.thread_updated",
  "discussion.thread_deleted",
]);
export type TaActivityAction = z.infer<typeof taActivityActionSchema>;

/**
 * "Sign in as this TA": for the next few minutes this account's sign-in
 * codes go to the asking admin's own notices chat, not the learner's.
 */
export const taAdminSignInResponseSchema = z.strictObject({
  email: z.string(),
  minutes: z.number().int().positive(),
});
export type TaAdminSignInResponse = z.infer<typeof taAdminSignInResponseSchema>;

export const taActivityEventSchema = z.strictObject({
  id: z.string().uuid(),
  action: z.string(),
  actor: personSchema.nullable(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  details: z.record(z.string(), z.unknown()),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  createdAt: z.string().datetime(),
});
export type TaActivityEvent = z.infer<typeof taActivityEventSchema>;

export const taActivityQuerySchema = z.object({
  before: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
});
export type TaActivityQuery = z.infer<typeof taActivityQuerySchema>;

export const taActivityResponseSchema = z.strictObject({
  events: z.array(taActivityEventSchema),
  /** Pass as `before` for older events; null at the end. */
  nextBefore: z.string().datetime().nullable(),
});
export type TaActivityResponse = z.infer<typeof taActivityResponseSchema>;

// --- The notices chat (name and picture the academy's notices show as) ---

export const noticesSenderSchema = z.strictObject({
  name: z.string(),
  avatarUrl: z.string().nullable(),
  /** The academy's name, the chat's name until an admin changes it. */
  academyName: z.string(),
  /** The app's square icon (the "P"), the chat's picture by default. */
  appIconUrl: z.string(),
});
export type NoticesSender = z.infer<typeof noticesSenderSchema>;

export const updateNoticesSenderRequestSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(NOTICES_SENDER_NAME_MAX_LENGTH),
    /** Sets the picture back to the app's square icon. */
    useAppIcon: z.literal(true),
  })
  .partial();
export type UpdateNoticesSenderRequest = z.infer<
  typeof updateNoticesSenderRequestSchema
>;
