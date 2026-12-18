import { z } from "zod";

/**
 * Chat: course groups, team groups and private chats, with WhatsApp's
 * patterns (CHAT_ROOM_PLAN.md). Live updates arrive on GET /chat/stream
 * (Server-Sent Events); everything is sent with ordinary requests.
 *
 * Message numbers (`seq`) are gapless per chat. `eventSeq` counts every
 * change in a chat (new, edited, deleted, pinned, reacted): a client keeps
 * the highest it has seen and asks GET .../changes?since= after a gap or a
 * reconnect.
 */

export const CHAT_BODY_MAX_CHARS = 2_000;
/** The stored limit; also keeps a message inside one live event. */
export const CHAT_BODY_MAX_BYTES = 6_000;
export const CHAT_PAGE_SIZE = 50;
export const CHAT_PAGE_MAX = 100;
/** Beyond this many changes a client reloads the latest page instead. */
export const CHAT_CHANGES_MAX = 200;
export const CHAT_EDIT_WINDOW_MINUTES = 15;
export const CHAT_DELETE_FOR_EVERYONE_HOURS = 48;
export const CHAT_RESTORE_DAYS = 7;
export const CHAT_MAX_PINNED_MESSAGES = 3;
export const CHAT_MAX_PINNED_CHATS = 3;
export const CHAT_RECEIPTS_MAX = 50;
export const CHAT_TEAM_ROOM_MAX_MEMBERS = 256;
export const CHAT_TEAM_ROOM_TITLE_MAX = 120;
/** Helpers may mute for at most this long. */
export const CHAT_HELPER_MAX_MUTE_MINUTES = 24 * 60;

export const chatRoomKindSchema = z.enum(["course", "team", "direct"]);
export type ChatRoomKind = z.infer<typeof chatRoomKindSchema>;
export const chatDirectStatusSchema = z.enum([
  "requested",
  "accepted",
  "declined",
]);
export const chatPostingPolicySchema = z.enum(["everyone", "staff_only"]);
export const chatRoomStatusSchema = z.enum(["active", "locked", "archived"]);
export const chatRoomRoleSchema = z.enum(["owner", "moderator", "member"]);
/** all; mentions (groups: only @mentions); none (muted for good). */
export const chatNotifyLevelSchema = z.enum(["all", "mentions", "none"]);
/** Mute for a while (WhatsApp: 8 hours, a week), for good, or unmute. */
export const chatMuteForSchema = z.enum(["8h", "1w", "always", "off"]);
export type ChatMuteFor = z.infer<typeof chatMuteForSchema>;
export const chatSenderRoleSchema = z.enum([
  "admin",
  "instructor",
  "staff",
  "helper",
  "learner",
]);
export type ChatSenderRole = z.infer<typeof chatSenderRoleSchema>;
export const chatReasonSchema = z.enum([
  "spam",
  "harassment",
  "scam",
  "inappropriate",
  "other",
]);
export type ChatReason = z.infer<typeof chatReasonSchema>;
export const chatRestrictionTypeSchema = z.enum(["mute", "ban", "no_direct"]);
export type ChatRestrictionType = z.infer<typeof chatRestrictionTypeSchema>;
export const chatReportStatusSchema = z.enum(["open", "actioned", "dismissed"]);
export const chatDirectPolicySchema = z.enum([
  "off",
  "staff_only",
  "course_peers",
]);
export type ChatDirectPolicy = z.infer<typeof chatDirectPolicySchema>;

const seqSchema = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const sinceSchema = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const isoDate = z.string();

export const chatRoomParamsSchema = z.strictObject({ roomId: z.uuid() });
export const chatMessageParamsSchema = z.strictObject({
  roomId: z.uuid(),
  seq: seqSchema,
});
export const chatCourseParamsSchema = z.strictObject({ courseId: z.uuid() });
export const chatUserParamsSchema = z.strictObject({ userId: z.uuid() });
export const chatRoomUserParamsSchema = z.strictObject({
  roomId: z.uuid(),
  userId: z.uuid(),
});
export const chatIdParamsSchema = z.strictObject({ id: z.uuid() });

export const chatPersonSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
  username: z.string().nullable().optional(),
});
export type ChatPerson = z.infer<typeof chatPersonSchema>;

export const CHAT_MAX_ATTACHMENTS_PER_MESSAGE = 10;
/** A learner's file in chat, any kind (the owner's choice, 18 Nov). */
export const CHAT_UPLOAD_LEARNER_MAX_BYTES = 200 * 1024 * 1024;
/**
 * Staff (admins, instructors, staff) have no limit of their own (the
 * owner's choice, 19 Nov): this is only storage's ceiling for one file
 * (Cloudflare R2: 5 TB, sent in parts).
 */
export const CHAT_UPLOAD_STAFF_MAX_BYTES = 5 * 1024 ** 4;
/**
 * Files larger than this go up in parts (S3 multipart): one request may
 * carry at most 5 GB, and a large file then survives a dropped part.
 */
export const CHAT_UPLOAD_MULTIPART_FROM_BYTES = 256 * 1024 * 1024;
/** The largest file this person may send in this chat. */
export function chatUploadMaxBytes(isStaff: boolean): number {
  return isStaff ? CHAT_UPLOAD_STAFF_MAX_BYTES : CHAT_UPLOAD_LEARNER_MAX_BYTES;
}
/** What one learner may upload per day across all chats. */
export const CHAT_UPLOAD_DAILY_BYTES = 300 * 1024 * 1024;
export const CHAT_VOICE_MAX_SECONDS = 15 * 60;
/** Types a browser may upload, by kind. No SVG/HTML: they can run script. */
export const CHAT_UPLOAD_MIME_TYPES = {
  image: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  video: ["video/mp4", "video/webm", "video/quicktime"],
  audio: ["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/aac"],
  file: [
    "application/pdf",
    "application/zip",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "text/plain",
    "text/csv",
    "text/markdown",
    "application/json",
    // Code and markup (SVG, HTML, JS...): stored under this neutral type, so
    // they are only ever downloaded, never shown in a page where they run.
    "application/octet-stream",
  ],
} as const;
/** Extensions sent as that download-only file (the browser's type for them varies). */
export const CHAT_UPLOAD_CODE_EXTENSIONS = [
  "svg",
  "html",
  "htm",
  "xhtml",
  "js",
  "mjs",
  "cjs",
  "jsx",
  "ts",
  "tsx",
  "css",
  "scss",
  "xml",
  "php",
  "py",
  "java",
  "c",
  "cpp",
  "h",
  "cs",
  "go",
  "rs",
  "rb",
  "sql",
  "sh",
  "bat",
  "ps1",
  "yml",
  "yaml",
  "toml",
  "ini",
  "env",
  "vue",
  "svelte",
  "ipynb",
] as const;
export const chatUploadKindSchema = z.enum(["image", "video", "audio", "file"]);
export type ChatUploadKind = z.infer<typeof chatUploadKindSchema>;

export const chatAttachmentSchema = z.object({
  id: z.uuid(),
  kind: chatUploadKindSchema,
  name: z.string(),
  mimeType: z.string(),
  size: z.number().int(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  waveform: z.array(z.number().int()).nullable(),
  /** Read with the session cookie (redirects to a signed URL). */
  url: z.string(),
  /**
   * The file on the CDN with this viewer's own token (`?t=`), valid for
   * hours. Only in answers to one person (never in the live stream); the
   * app falls back to `url` when it is missing or stops loading.
   */
  directUrl: z.string().optional(),
});
export type ChatAttachment = z.infer<typeof chatAttachmentSchema>;

export const chatCreateUploadRequestSchema = z.strictObject({
  kind: chatUploadKindSchema,
  name: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(1).max(120),
  size: z.number().int().min(1),
  width: z.number().int().min(1).max(20_000).optional(),
  height: z.number().int().min(1).max(20_000).optional(),
  durationMs: z
    .number()
    .int()
    .min(0)
    .max(60 * 60 * 1000)
    .optional(),
  waveform: z.array(z.number().int().min(0).max(100)).max(128).optional(),
});
export const chatCreateUploadResponseSchema = z.object({
  uploadId: z.uuid(),
  /** PUT the file here with exactly these headers. */
  uploadUrl: z.string(),
  headers: z.record(z.string(), z.string()),
  /** True when the URL is the API itself (development without object storage). */
  viaApi: z.boolean(),
  /**
   * A large file goes up in parts instead (`uploadUrl` is then empty):
   * PUT bytes [i·partSize, (i+1)·partSize) to `partUrls[i]`, then complete
   * the upload with `storageUploadId`.
   */
  multipart: z
    .object({
      storageUploadId: z.string(),
      partSize: z.number().int().min(1),
      partUrls: z.array(z.string()).min(1),
    })
    .optional(),
});
export const chatUploadParamsSchema = z.strictObject({ uploadId: z.uuid() });
export const chatCompleteUploadRequestSchema = z
  .strictObject({
    /** The multipart upload to join (a file sent in parts). */
    storageUploadId: z.string().min(1).max(1024).optional(),
  })
  .optional();
export const chatCompleteUploadResponseSchema = z.object({
  attachment: chatAttachmentSchema,
});
export const chatReadUploadQuerySchema = z.strictObject({
  download: z.enum(["1", "0"]).optional(),
  /** "1": answer with the short-lived link as JSON (the preview reads text). */
  link: z.enum(["1"]).optional(),
  /** A retry after a failed load: makes the address new, so not cached. */
  r: z
    .string()
    .regex(/^\d{1,15}$/)
    .optional(),
});
export const chatUploadLinkResponseSchema = z.object({ url: z.string() });
export type ChatUploadLink = z.infer<typeof chatUploadLinkResponseSchema>;

/** `v` only makes the address change when the picture does (caching). */
/**
 * Clear chat (your copy of its messages, up to now) or, for a private chat,
 * delete it from your list until either of you writes again.
 */
export const chatClearRoomRequestSchema = z.strictObject({
  deleteChat: z.boolean().optional(),
});
export type ChatClearRoomRequest = z.infer<typeof chatClearRoomRequestSchema>;

export const chatRoomIconQuerySchema = z.strictObject({
  v: z.string().max(200).optional(),
});

export const chatSenderSchema = chatPersonSchema.extend({
  role: chatSenderRoleSchema,
  /**
   * A team member's own title ("Lead Engineer"), shown as their badge in
   * place of the role's name. Null or absent: the role's default badge.
   */
  title: z.string().nullable().optional(),
});

/** Chat tasks (CHAT_TASKS_PLAN_V2.md): where a task stands. */
export const chatTaskStatusSchema = z.enum(["todo", "doing", "done"]);
export type ChatTaskStatus = z.infer<typeof chatTaskStatusSchema>;
/** A day, as `yyyy-mm-dd`. */
const taskDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const chatTaskSchema = z.object({
  /** The task's own number: it keeps it when forwarded to another chat. */
  id: z.string(),
  status: chatTaskStatusSchema,
  title: z.string(),
  /** A current member of the chat, or null while nobody has it. */
  assignee: chatPersonSchema.nullable(),
  dueOn: taskDaySchema.nullable(),
  /** When the status last changed (the task's age in its status). */
  statusChangedAt: z.string(),
});
export type ChatTask = z.infer<typeof chatTaskSchema>;

export const chatMessageSchema = z.object({
  id: z.uuid(),
  roomId: z.uuid(),
  seq: z.number().int(),
  eventSeq: z.number().int(),
  kind: z.enum(["text", "system"]),
  sender: chatSenderSchema.nullable(),
  /**
   * The id the sending app gave it: that app swaps its "sending" copy for
   * this message however it arrives (reply or live stream), never both.
   */
  clientId: z.string().nullable().optional(),
  /** Forwarded from another chat ("Forwarded" above the text). */
  forwarded: z.boolean().optional(),
  /** Empty when deleted. */
  body: z.string(),
  replyTo: z
    .object({
      seq: z.number().int(),
      senderName: z.string().nullable(),
      preview: z.string(),
      deleted: z.boolean(),
      /**
       * The quoted message's first photo, video, voice message or file, so
       * the quote shows "📷 Photo" with a thumbnail as in WhatsApp.
       */
      media: z
        .object({
          kind: chatUploadKindSchema,
          url: z.string(),
          /** As on an attachment: the CDN link with this viewer's token. */
          directUrl: z.string().optional(),
          name: z.string(),
          durationMs: z.number().int().nullable(),
          /** Files on the quoted message. */
          count: z.number().int(),
        })
        .nullable()
        .optional(),
      /**
       * "Reply privately": the group the quoted message is in (WhatsApp
       * shows "Name · Group" over the quote). Absent for a reply in the
       * same chat.
       */
      roomId: z.uuid().optional(),
      roomName: z.string().nullable().optional(),
    })
    .nullable(),
  mentions: z.array(z.uuid()),
  /**
   * The people mentioned, with their names: only these @names (and
   * @everyone with mentionAll) are shown as mentions; any other "@word"
   * is plain text. Missing from an older API.
   */
  mentioned: z.array(z.object({ id: z.uuid(), name: z.string() })).optional(),
  mentionAll: z.boolean(),
  /** Emoji → count. */
  reactions: z.record(z.string(), z.number().int()),
  /** Photos, videos, voice messages and documents (empty when deleted). */
  attachments: z.array(chatAttachmentSchema),
  /**
   * Files the sender deleted to free their storage space: the message
   * shows "This file was deleted" in their place. Absent when none.
   */
  removedFiles: z
    .array(z.object({ kind: chatUploadKindSchema, name: z.string() }))
    .optional(),
  pinned: z.boolean(),
  /** Marked as a task (staff-only chats). Absent when not a task. */
  task: chatTaskSchema.nullable().optional(),
  createdAt: isoDate,
  editedAt: isoDate.nullable(),
  /** "This message was deleted" / "…deleted by admin X". */
  deleted: z
    .object({
      by: z.enum(["self", "admin", "purge"]),
      byName: z.string().nullable(),
      /** Staff may restore an admin deletion for a few days. */
      restorable: z.boolean(),
    })
    .nullable(),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const chatRestrictionSummarySchema = z.object({
  type: chatRestrictionTypeSchema,
  until: isoDate.nullable(),
  platformWide: z.boolean(),
});

export const chatRoomSummarySchema = z.object({
  id: z.uuid(),
  kind: chatRoomKindSchema,
  title: z.string(),
  courseId: z.uuid().nullable(),
  /**
   * The academy's notices chat (sign-in codes for TA accounts and other
   * account notices): read-only, and it cannot be blocked or deleted.
   */
  notices: z.boolean().optional(),
  /**
   * Groups: where their picture is read (an API path, like attachments):
   * the icon an admin set, else the course's picture; null for none.
   * Private chats use the person's picture.
   */
  iconUrl: z.string().nullable(),
  /**
   * The same picture straight from the CDN: public for a course picture,
   * else with this viewer's token (`?t=`). The app falls back to `iconUrl`.
   */
  iconDirectUrl: z.string().optional(),
  /** An admin set this group's icon (it can be removed). */
  customIcon: z.boolean(),
  /** Private chats: the other person. */
  peer: chatSenderSchema.nullable(),
  directStatus: chatDirectStatusSchema.nullable(),
  /** Private chat requests: whether you sent it (waiting) or received it. */
  requestedByMe: z.boolean().nullable(),
  postingPolicy: chatPostingPolicySchema,
  slowModeSeconds: z.number().int(),
  status: chatRoomStatusSchema,
  lastSeq: z.number().int(),
  lastEventSeq: z.number().int(),
  lastMessage: z
    .object({
      seq: z.number().int(),
      senderId: z.uuid().nullable(),
      senderName: z.string().nullable(),
      preview: z.string(),
      deleted: z.boolean(),
      createdAt: isoDate,
    })
    .nullable(),
  lastMessageAt: isoDate.nullable(),
  /**
   * WhatsApp's "Reacted 👍 to: …" in the chat list: the newest reaction by
   * you or to your message, when newer than the last message.
   */
  lastReaction: z
    .object({
      emoji: z.string(),
      byId: z.uuid(),
      byName: z.string(),
      /** The message reacted to, as one line. */
      preview: z.string(),
      at: isoDate,
    })
    .nullable()
    .optional(),
  unreadCount: z.number().int(),
  /** Open tasks (only in chats where tasks are allowed, only when above 0). */
  openTaskCount: z.number().int().optional(),
  /**
   * How far the others have received and read your messages (the ticks).
   * Private chats: the other person (read is null when either of you turned
   * read receipts off). Groups: everyone else in the group (WhatsApp: two
   * ticks once all have it, blue once all read it); null with nobody else.
   */
  peerDeliveredSeq: z.number().int().nullable(),
  peerReadSeq: z.number().int().nullable(),
  me: z.object({
    roomRole: chatRoomRoleSchema,
    notifyLevel: chatNotifyLevelSchema,
    /**
     * Muted until then (8 hours, a week); null when not muted for a while.
     * Muted for good is notifyLevel "none".
     */
    mutedUntil: isoDate.nullable(),
    archived: z.boolean(),
    pinned: z.boolean(),
    /** Your read receipts here (staff): null follows your setting. */
    readReceipts: z.boolean().nullable().optional(),
    lastReadSeq: z.number().int(),
    canPost: z.boolean(),
    /** Why posting is off, for the bar that replaces the message box. */
    cannotPostReason: z
      .enum([
        "staff_only",
        "locked",
        "archived",
        "muted",
        "request_pending",
        "request_declined",
        "direct_not_allowed",
        "blocked",
        /** Reading an open free course's group without having joined it. */
        "not_joined",
        /** A learner's chat with staff: the staff member writes first. */
        "staff_first",
        /** The academy's notices chat: it writes, nobody replies. */
        "notices",
      ])
      .nullable(),
    canModerate: z.boolean(),
    isHelper: z.boolean(),
    /** The largest file you may send here (chat details only). */
    uploadMaxBytes: z.number().int().optional(),
    restriction: chatRestrictionSummarySchema.nullable(),
  }),
});
export type ChatRoomSummary = z.infer<typeof chatRoomSummarySchema>;

export const chatRoomListQuerySchema = z.strictObject({
  archived: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});
export const chatRoomListResponseSchema = z.object({
  rooms: z.array(chatRoomSummarySchema),
  /** Private chat requests waiting for you. */
  requestsCount: z.number().int(),
  unreadTotal: z.number().int(),
});

export const chatRoomDetailSchema = chatRoomSummarySchema.extend({
  /** Messages here can be made tasks (every active member is chat staff). */
  tasksEnabled: z.boolean().optional(),
  description: z.string().nullable(),
  directMessagesAllowed: z.boolean(),
  attachmentsAllowed: z.boolean(),
  memberCount: z.number().int().nullable(),
  pinnedMessages: z.array(chatMessageSchema),
  /** Groups: a few members' names for the header ("You, Asha, Ravi…"). */
  memberNames: z.array(z.string()),
  /**
   * Private chats: the other person's "online" / "last seen". Null when
   * either of you hides it (Settings › Privacy), as in WhatsApp.
   */
  peerPresence: z
    .object({ online: z.boolean(), lastSeenAt: isoDate.nullable() })
    .nullable(),
});
export type ChatRoomDetail = z.infer<typeof chatRoomDetailSchema>;

/** Message info for your own message: who has read and received it. */
/** A person in Message info, with when it reached them (null: not known). */
export const chatReceiptPersonSchema = chatPersonSchema.extend({
  at: isoDate.nullable(),
});
export const chatMessageInfoSchema = z.object({
  readBy: z.array(chatReceiptPersonSchema),
  deliveredTo: z.array(chatReceiptPersonSchema),
  /** Members it has not reached yet. */
  waiting: z.number().int(),
  /** Read receipts are off for this private chat (yours or theirs). */
  receiptsHidden: z.boolean(),
});
export type ChatMessageInfo = z.infer<typeof chatMessageInfoSchema>;

/** Who reacted to a message, and with what (tap the reactions under it). */
export const chatReactionPersonSchema = chatPersonSchema.extend({
  emoji: z.string(),
  at: isoDate,
});
export type ChatReactionPerson = z.infer<typeof chatReactionPersonSchema>;
export const chatMessageReactionsSchema = z.object({
  /** You first, then the newest. */
  reactions: z.array(chatReactionPersonSchema),
});
export type ChatMessageReactions = z.infer<typeof chatMessageReactionsSchema>;

/** Your chat privacy and preferences (WhatsApp Settings › Privacy, Chats). */
export const chatProfileSchema = z.object({
  showPresence: z.boolean(),
  readReceipts: z.boolean(),
  enterToSend: z.boolean(),
  /** Whether you may turn read receipts off (chat staff only). */
  readReceiptsChoice: z.boolean().optional(),
});
export type ChatProfile = z.infer<typeof chatProfileSchema>;
export const updateChatProfileRequestSchema = chatProfileSchema
  .omit({ readReceiptsChoice: true })
  .partial()
  .strict();
export type UpdateChatProfileRequest = z.infer<
  typeof updateChatProfileRequestSchema
>;

/** "Search in this chat": words anywhere in a message, newest first. */
export const chatMessageSearchQuerySchema = z.strictObject({
  q: z.string().trim().min(2).max(100),
  before: seqSchema.optional(),
});
export const chatMessageSearchResponseSchema = z.object({
  messages: z.array(chatMessageSchema),
  hasMore: z.boolean(),
});
export type ChatMessageSearchResponse = z.infer<
  typeof chatMessageSearchResponseSchema
>;

export const chatMessageListQuerySchema = z.strictObject({
  before: seqSchema.optional(),
  after: sinceSchema.optional(),
  /** Messages around this one (jump to a reply or search hit). */
  around: seqSchema.optional(),
  limit: z.coerce.number().int().min(1).max(CHAT_PAGE_MAX).optional(),
});
export const chatMessageListResponseSchema = z.object({
  messages: z.array(chatMessageSchema),
  hasMoreBefore: z.boolean(),
  hasMoreAfter: z.boolean(),
  lastSeq: z.number().int(),
  lastEventSeq: z.number().int(),
  /** The oldest message still kept (older ones were removed by retention). */
  oldestSeq: z.number().int().nullable(),
});

export const chatChangesQuerySchema = z.strictObject({ since: sinceSchema });
export const chatChangesResponseSchema = z.object({
  /** Too far behind (or behind the retention window): reload the latest page. */
  reset: z.boolean(),
  messages: z.array(chatMessageSchema),
  lastSeq: z.number().int(),
  lastEventSeq: z.number().int(),
});

export const chatSendMessageRequestSchema = z
  .strictObject({
    clientId: z.uuid(),
    /** The text, or a caption when files are attached (then it may be empty). */
    body: z.string().trim().max(CHAT_BODY_MAX_CHARS).default(""),
    replyToSeq: seqSchema.optional(),
    /**
     * "Reply privately": `replyToSeq` numbers a message of this group, sent
     * by the person this private chat is with.
     */
    replyToRoomId: z.uuid().optional(),
    mentions: z.array(z.uuid()).max(50).optional(),
    mentionAll: z.boolean().optional(),
    /** Uploads finished with POST /chat/uploads/:id/complete. */
    attachmentIds: z
      .array(z.uuid())
      .max(CHAT_MAX_ATTACHMENTS_PER_MESSAGE)
      .optional(),
  })
  .refine(
    (value) => value.body.length > 0 || (value.attachmentIds?.length ?? 0) > 0,
    { message: "A message needs text or a file", path: ["body"] },
  );
export type ChatSendMessageRequest = z.infer<
  typeof chatSendMessageRequestSchema
>;
export const chatSendMessageResponseSchema = z.object({
  message: chatMessageSchema,
  /** The same client id was sent before: this is the stored message. */
  duplicate: z.boolean(),
});

export const chatEditMessageRequestSchema = z.strictObject({
  body: z.string().trim().min(1).max(CHAT_BODY_MAX_CHARS),
});
export const chatDeleteMessageQuerySchema = z.strictObject({
  for: z.enum(["everyone", "me"]).default("everyone"),
});
export const chatReactionRequestSchema = z.strictObject({
  /** null removes your reaction. One reaction per person, like WhatsApp. */
  emoji: z.string().trim().min(1).max(16).nullable(),
});
/** WhatsApp's limits: up to 5 chats at once; we take 10 messages at a time. */
export const CHAT_FORWARD_MAX_CHATS = 5;
export const CHAT_FORWARD_MAX_MESSAGES = 10;
export const chatForwardRequestSchema = z.strictObject({
  fromRoomId: z.uuid(),
  seqs: z.array(seqSchema).min(1).max(CHAT_FORWARD_MAX_MESSAGES),
  toRoomIds: z.array(z.uuid()).min(1).max(CHAT_FORWARD_MAX_CHATS),
});
export type ChatForwardRequest = z.infer<typeof chatForwardRequestSchema>;
export const chatForwardResponseSchema = z.object({
  /** Per chat: how many were sent, and why it stopped if it did. */
  results: z.array(
    z.object({
      roomId: z.uuid(),
      sent: z.number().int(),
      error: z.string().nullable(),
    }),
  ),
});
export type ChatForwardResponse = z.infer<typeof chatForwardResponseSchema>;

export const chatMessageResponseSchema = z.object({
  message: chatMessageSchema,
});
export const chatOkResponseSchema = z.object({ ok: z.literal(true) });

export const chatReceiptsRequestSchema = z.strictObject({
  receipts: z
    .array(
      z.strictObject({
        roomId: z.uuid(),
        readSeq: sinceSchema.optional(),
        deliveredSeq: sinceSchema.optional(),
      }),
    )
    .min(1)
    .max(CHAT_RECEIPTS_MAX),
});

export const chatMemberStateRequestSchema = z
  .strictObject({
    /** Also ends a mute for a while. */
    notifyLevel: chatNotifyLevelSchema.optional(),
    muteFor: chatMuteForSchema.optional(),
    archived: z.boolean().optional(),
    pinned: z.boolean().optional(),
    /**
     * Admins and instructors: read receipts in this chat. Null follows
     * their setting for all chats (Settings › Privacy).
     */
    readReceipts: z.boolean().nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Nothing to change");

export const chatRoomSettingsRequestSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(1_000).nullable().optional(),
    postingPolicy: chatPostingPolicySchema.optional(),
    slowModeSeconds: z.number().int().min(0).max(3_600).optional(),
    directMessagesAllowed: z.boolean().optional(),
    attachmentsAllowed: z.boolean().optional(),
    /** An uploaded photo (chat upload) as the group's icon; null: none. */
    iconUploadId: z.uuid().nullable().optional(),
    status: chatRoomStatusSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Nothing to change");

export const chatCreateTeamRoomRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(CHAT_TEAM_ROOM_TITLE_MAX),
  description: z.string().trim().max(1_000).optional(),
  memberIds: z.array(z.uuid()).max(CHAT_TEAM_ROOM_MAX_MEMBERS).default([]),
});
export type ChatCreateTeamRoomRequest = z.input<
  typeof chatCreateTeamRoomRequestSchema
>;
export const chatTeamMembersRequestSchema = z.strictObject({
  userIds: z.array(z.uuid()).min(1).max(CHAT_TEAM_ROOM_MAX_MEMBERS),
});

export const chatRoomResponseSchema = z.object({ room: chatRoomDetailSchema });

export const chatMemberListQuerySchema = z.strictObject({
  search: z.string().trim().max(80).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export const chatMemberSchema = chatPersonSchema.extend({
  role: chatSenderRoleSchema,
  /** See `chatSenderSchema.title`. */
  title: z.string().nullable().optional(),
  /** Group admin (staff) or helper, for the member list tag. */
  isAdmin: z.boolean(),
  isHelper: z.boolean(),
});
export const chatMemberListResponseSchema = z.object({
  members: z.array(chatMemberSchema),
  nextCursor: z.string().nullable(),
  total: z.number().int().nullable(),
});

export const chatStartDirectRequestSchema = z.strictObject({
  userId: z.uuid(),
  /**
   * A first text message: opens the chat and sends it in one request.
   * Idempotent by `clientId`, as POST /chat/rooms/:roomId/messages.
   */
  message: z
    .strictObject({
      clientId: z.uuid(),
      body: z.string().trim().min(1).max(CHAT_BODY_MAX_CHARS),
    })
    .optional(),
});
export type ChatStartDirectRequest = z.infer<
  typeof chatStartDirectRequestSchema
>;
export const chatStartDirectResponseSchema = z.object({
  room: chatRoomDetailSchema,
  created: z.boolean(),
  /** The first message, when one was sent with the request. */
  message: chatMessageSchema.optional(),
});
export type ChatStartDirectResponse = z.infer<
  typeof chatStartDirectResponseSchema
>;

export const chatCandidatesQuerySchema = z.strictObject({
  search: z.string().trim().max(80).optional(),
});
export const chatCandidatesResponseSchema = z.object({
  /** With a search: everyone found whom you may message. */
  results: z.array(chatSenderSchema),
  staff: z.array(chatSenderSchema),
  courses: z.array(
    z.object({
      courseId: z.uuid(),
      title: z.string(),
      /** The instructor allows private chats between learners here. */
      directAllowed: z.boolean(),
      people: z.array(chatSenderSchema),
    }),
  ),
});

/**
 * The card a name or picture in a chat opens (WhatsApp's contact pop-up,
 * Telegram's profile): enough to message them, mention them or open their
 * profile, and the groups you share.
 */
export const chatPersonCardResponseSchema = z.object({
  person: chatPersonSchema.extend({
    /** Their public profile address, when they have one. */
    username: z.string().nullable(),
  }),
  /** Your private chat with them, when there is one. */
  directRoomId: z.uuid().nullable(),
  /** Why "Message" can't start a chat now; null when it can. */
  messageBlocked: z
    .enum(["self", "deleted", "blocked", "staffFirst", "notAllowed"])
    .nullable(),
  /** "online" / "last seen", as in a chat's header; null when hidden. */
  peerPresence: z
    .object({ online: z.boolean(), lastSeenAt: isoDate.nullable() })
    .nullable()
    .optional(),
  /** You blocked them. */
  blockedByMe: z.boolean(),
  commonGroups: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      iconUrl: z.string().nullable(),
      iconDirectUrl: z.string().optional(),
    }),
  ),
});
export type ChatPersonCardResponse = z.infer<
  typeof chatPersonCardResponseSchema
>;

export const chatBlockListResponseSchema = z.object({
  blocked: z.array(chatPersonSchema.extend({ blockedAt: isoDate })),
});
export type ChatBlockListResponse = z.infer<typeof chatBlockListResponseSchema>;

export const chatCreateRestrictionRequestSchema = z.strictObject({
  userId: z.uuid(),
  /** Omitted or null: across all chats (instructors and admins only). */
  roomId: z.uuid().nullable().optional(),
  type: chatRestrictionTypeSchema,
  /** Omitted or null: until lifted. */
  durationMinutes: z
    .number()
    .int()
    .min(1)
    .max(60 * 24 * 365)
    .nullable()
    .optional(),
  reason: chatReasonSchema,
  note: z.string().trim().max(500).optional(),
});
export const chatRestrictionSchema = z.object({
  id: z.uuid(),
  user: chatPersonSchema,
  roomId: z.uuid().nullable(),
  roomTitle: z.string().nullable(),
  type: chatRestrictionTypeSchema,
  until: isoDate.nullable(),
  reason: chatReasonSchema,
  note: z.string().nullable(),
  createdBy: chatPersonSchema.nullable(),
  createdAt: isoDate,
  revokedAt: isoDate.nullable(),
});
export const chatRestrictionResponseSchema = z.object({
  restriction: chatRestrictionSchema,
});
export const chatRestrictionListQuerySchema = z.strictObject({
  roomId: z.uuid().optional(),
  platform: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  active: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});
export const chatRestrictionListResponseSchema = z.object({
  restrictions: z.array(chatRestrictionSchema),
});

export const chatReportRequestSchema = z.strictObject({
  reason: chatReasonSchema,
  details: z.string().trim().max(1_000).optional(),
  /** Also block the sender (you stop seeing their messages). */
  block: z.boolean().optional(),
});
export const chatReportSchema = z.object({
  id: z.uuid(),
  roomId: z.uuid(),
  roomKind: chatRoomKindSchema,
  roomTitle: z.string(),
  seq: z.number().int(),
  reason: chatReasonSchema,
  details: z.string().nullable(),
  reportedUser: chatPersonSchema.nullable(),
  reporter: chatPersonSchema.nullable(),
  /** Same message reported by others. */
  reportCount: z.number().int(),
  snapshot: z.object({
    senderName: z.string().nullable(),
    body: z.string(),
    sentAt: isoDate,
    context: z.array(
      z.object({
        seq: z.string(),
        senderName: z.string().nullable(),
        body: z.string(),
      }),
    ),
  }),
  status: chatReportStatusSchema,
  createdAt: isoDate,
  handledAt: isoDate.nullable(),
});
export const chatReportListQuerySchema = z.strictObject({
  status: chatReportStatusSchema.optional(),
  roomId: z.uuid().optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export const chatReportListResponseSchema = z.object({
  reports: z.array(chatReportSchema),
  nextCursor: z.string().nullable(),
});
export const chatHandleReportRequestSchema = z.strictObject({
  status: z.enum(["actioned", "dismissed"]),
});

export const chatModerationLogQuerySchema = z.strictObject({
  roomId: z.uuid().optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export const chatModerationLogResponseSchema = z.object({
  entries: z.array(
    z.object({
      id: z.uuid(),
      action: z.string(),
      actor: chatPersonSchema.nullable(),
      roomId: z.uuid().nullable(),
      targetUser: chatPersonSchema.nullable(),
      seq: z.number().int().nullable(),
      details: z.record(z.string(), z.unknown()),
      createdAt: isoDate,
    }),
  ),
  nextCursor: z.string().nullable(),
});

export const chatStarListResponseSchema = z.object({
  messages: z.array(
    chatMessageSchema.extend({ roomTitle: z.string(), starredAt: isoDate }),
  ),
});

/** Chat tasks (CHAT_TASKS_PLAN_V2.md): what a person sends to make or change one. */
export const CHAT_TASKS_PAGE_SIZE = 30;
export const CHAT_TASK_TITLE_MAX_CHARS = 200;
const taskTitleSchema = z.string().trim().min(1).max(CHAT_TASK_TITLE_MAX_CHARS);
export const chatTaskCreateRequestSchema = z.strictObject({
  /** Left out: the message's text (a message with only files needs one). */
  title: taskTitleSchema.optional(),
  /** Left out: the other person in a 2-person chat, else the maker. Null: nobody. */
  assigneeId: z.uuid().nullable().optional(),
  dueOn: taskDaySchema.nullable().optional(),
});
export type ChatTaskCreateRequest = z.infer<typeof chatTaskCreateRequestSchema>;
export const chatTaskUpdateRequestSchema = z
  .strictObject({
    status: chatTaskStatusSchema.optional(),
    title: taskTitleSchema.optional(),
    assigneeId: z.uuid().nullable().optional(),
    dueOn: taskDaySchema.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Nothing to change");
export type ChatTaskUpdateRequest = z.infer<typeof chatTaskUpdateRequestSchema>;
/** Change a task by its number (status, title, day; not its assignee: forward it). */
export const chatTaskPatchRequestSchema = z
  .strictObject({
    status: chatTaskStatusSchema.optional(),
    title: taskTitleSchema.optional(),
    dueOn: taskDaySchema.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Nothing to change");
export type ChatTaskPatchRequest = z.infer<typeof chatTaskPatchRequestSchema>;

export const chatTaskListQuerySchema = z.strictObject({
  status: chatTaskStatusSchema.default("todo"),
  /** "1": only the tasks given to you. */
  mine: z.enum(["1"]).optional(),
  /** `nextCursor` of the previous page. */
  cursor: seqSchema.optional(),
});
export const chatTaskListResponseSchema = z.object({
  /** Newest first. */
  messages: z.array(chatMessageSchema),
  nextCursor: z.number().int().nullable(),
});
export type ChatTaskListResponse = z.infer<typeof chatTaskListResponseSchema>;

/** All tasks, across every chat the person is in (staff). */
export const chatAllTasksQuerySchema = z.strictObject({
  status: chatTaskStatusSchema.default("todo"),
  /** "me" or a person's id; left out: everyone. */
  person: z.union([z.literal("me"), z.uuid()]).optional(),
  cursor: seqSchema.optional(),
});
export type ChatAllTasksQuery = z.infer<typeof chatAllTasksQuerySchema>;
export const chatAllTasksResponseSchema = z.object({
  items: z.array(
    z.object({
      roomId: z.uuid(),
      roomTitle: z.string(),
      message: chatMessageSchema,
    }),
  ),
  nextCursor: z.number().int().nullable(),
  /** Per person, over all their tasks (first page only). */
  summary: z
    .array(
      z.object({
        person: chatPersonSchema,
        todo: z.number().int(),
        doing: z.number().int(),
        overdue: z.number().int(),
      }),
    )
    .optional(),
});
export type ChatAllTasksResponse = z.infer<typeof chatAllTasksResponseSchema>;

/** A task is "stuck" when it has sat in Doing this many days. */
export const CHAT_TASK_STUCK_DAYS = 3;
const taskIdSchema = z.string().regex(/^\d{1,18}$/);
export const chatTaskParamsSchema = z.strictObject({ taskId: taskIdSchema });

/** Forward a task: it moves to this person (task management v3). */
export const chatTaskForwardRequestSchema = z.strictObject({
  assigneeId: z.uuid(),
});
export type ChatTaskForwardRequest = z.infer<
  typeof chatTaskForwardRequestSchema
>;
export const chatTaskForwardResponseSchema = z.object({
  taskId: z.string(),
  /** Where the task is now: the chat with the new assignee. */
  roomId: z.uuid(),
  seq: z.number().int(),
});

export const chatTaskEventKindSchema = z.enum([
  "created",
  "assigned",
  "status",
  "title",
  "due",
  "forwarded",
]);
export const chatTaskEventSchema = z.object({
  id: z.string(),
  kind: chatTaskEventKindSchema,
  actor: chatPersonSchema.nullable(),
  /** Status words, a person's name, a title or a day. */
  from: z.string().nullable(),
  to: z.string().nullable(),
  at: z.string(),
});
export type ChatTaskEvent = z.infer<typeof chatTaskEventSchema>;

/** One task as the overview and the task page show it. */
export const chatTaskSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  status: chatTaskStatusSchema,
  dueOn: taskDaySchema.nullable(),
  statusChangedAt: z.string(),
  assignee: chatPersonSchema.nullable(),
  assignedBy: chatPersonSchema.nullable(),
  forwardedBy: chatPersonSchema.nullable(),
  /** Sat in Doing for CHAT_TASK_STUCK_DAYS or more. */
  stuck: z.boolean(),
  overdue: z.boolean(),
  /** The chat the task is in now; null when the viewer is not in it. */
  roomId: z.uuid().nullable(),
  seq: z.number().int(),
  roomTitle: z.string().nullable(),
});
export type ChatTaskSummary = z.infer<typeof chatTaskSummarySchema>;

/** "team": every task (task admins); "given": what you gave or forwarded. */
export const chatTaskOverviewQuerySchema = z.strictObject({
  view: z.enum(["team", "given"]).default("team"),
  status: chatTaskStatusSchema.default("todo"),
  person: z.uuid().optional(),
  cursor: seqSchema.optional(),
});
export type ChatTaskOverviewQuery = z.infer<typeof chatTaskOverviewQuerySchema>;
export const chatTaskOverviewResponseSchema = z.object({
  items: z.array(chatTaskSummarySchema),
  nextCursor: z.number().int().nullable(),
  summary: z
    .array(
      z.object({
        person: chatPersonSchema,
        todo: z.number().int(),
        doing: z.number().int(),
        overdue: z.number().int(),
        stuck: z.number().int(),
      }),
    )
    .optional(),
});
export type ChatTaskOverviewResponse = z.infer<
  typeof chatTaskOverviewResponseSchema
>;

export const chatTaskDetailResponseSchema = z.object({
  task: chatTaskSummarySchema,
  /** The message the task was made from (text only). */
  body: z.string(),
  attachmentCount: z.number().int(),
  events: z.array(chatTaskEventSchema),
  /** The viewer may forward it (a task admin, or its assignee or maker). */
  canForward: z.boolean(),
  /** The viewer may change its status, day and title. */
  canChange: z.boolean(),
});
export type ChatTaskDetailResponse = z.infer<
  typeof chatTaskDetailResponseSchema
>;

/**
 * Speak to text (staff only): record, get English, Hindi (Devanagari) or
 * Hinglish (Hindi written in English letters) text in the box,
 * edit, send as a normal message. No audio is kept.
 *
 * The browser cuts the recording into parts of at most
 * CHAT_SPEECH_PART_MAX_SECONDS (16 kHz mono 16-bit WAV, cut at a pause)
 * and sends them side by side; the text of each comes back separately.
 */
export const CHAT_SPEECH_MAX_SECONDS = 180;
export const CHAT_SPEECH_PART_MAX_SECONDS = 29;
export const CHAT_SPEECH_SAMPLE_RATE = 16_000;
/** A 29 s part at 16 kHz mono 16-bit, plus its WAV header, with room. */
export const CHAT_SPEECH_PART_MAX_BYTES = 1_000_000;
export const CHAT_SPEECH_KEYTERMS_MAX = 50;

export const chatSpeechOutputSchema = z.enum(["en", "hi", "hinglish"]);
export type ChatSpeechOutput = z.infer<typeof chatSpeechOutputSchema>;

export const chatSpeechQuerySchema = z.strictObject({
  output: chatSpeechOutputSchema,
});
export const chatSpeechResponseSchema = z.object({
  text: z.string(),
  /** Seconds of speech in this part (counted against the daily allowance). */
  seconds: z.number(),
  secondsLeftToday: z.number().int(),
});
export type ChatSpeechResponse = z.infer<typeof chatSpeechResponseSchema>;
export const chatSpeechStatusResponseSchema = z.object({
  /** Off when the server has no key, the academy turned it off, or you aren't staff. */
  available: z.boolean(),
  maxSeconds: z.number().int(),
  partSeconds: z.number().int(),
  secondsLeftToday: z.number().int(),
});
export type ChatSpeechStatus = z.infer<typeof chatSpeechStatusResponseSchema>;

const speechKeytermSchema = z.string().trim().min(1).max(60);

export const chatSettingsSchema = z.object({
  directPolicy: chatDirectPolicySchema,
  courseRetentionMonths: z.number().int(),
  maxDirectRequestsPerDay: z.number().int(),
  maxHelpersPerRoom: z.number().int(),
  speechToTextEnabled: z.boolean(),
  /** Speak to text minutes each staff member may use in 24 hours. */
  speechMinutesPerDay: z.number().int(),
  /** Names and words the speech service should spell right (ProCodrr, Claude…). */
  speechKeyterms: z.array(z.string()),
});
export type ChatSettings = z.infer<typeof chatSettingsSchema>;
export const chatUpdateSettingsRequestSchema = z
  .strictObject({
    directPolicy: chatDirectPolicySchema.optional(),
    courseRetentionMonths: z.number().int().min(1).max(120).optional(),
    maxDirectRequestsPerDay: z.number().int().min(0).max(1_000).optional(),
    maxHelpersPerRoom: z.number().int().min(0).max(100).optional(),
    speechToTextEnabled: z.boolean().optional(),
    speechMinutesPerDay: z
      .number()
      .int()
      .min(0)
      .max(24 * 60)
      .optional(),
    speechKeyterms: z
      .array(speechKeytermSchema)
      .max(CHAT_SPEECH_KEYTERMS_MAX)
      .optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Nothing to change");
export type ChatUpdateSettingsRequest = z.infer<
  typeof chatUpdateSettingsRequestSchema
>;
export const chatSettingsResponseSchema = z.object({
  settings: chatSettingsSchema,
});
export type ChatSettingsResponse = z.infer<typeof chatSettingsResponseSchema>;

/**
 * Events on GET /chat/stream (`event:` name → `data:` JSON). The stream
 * also carries `notifications.changed`, so a tab needs only this one.
 */
export const chatStreamEventNames = [
  "ready",
  "chat.message",
  "chat.message_updated",
  "chat.read",
  "chat.typing",
  "chat.group_read",
  "chat.presence",
  "chat.room_updated",
  "chat.room_added",
  "chat.removed",
  "resync",
  "notifications.changed",
] as const;
export type ChatStreamEventName = (typeof chatStreamEventNames)[number];

export interface ChatStreamReadyEvent {
  connectionId: string;
  serverTime: string;
  /** Your chats' heads: fetch changes only for chats ahead of what you have. */
  rooms: Array<{ id: string; lastSeq: number; lastEventSeq: number }>;
}
export interface ChatStreamPointer {
  roomId: string;
  seq: number;
  eventSeq: number;
  /** The event was too big to carry the message: fetch it. */
  pointer: true;
}
export interface ChatStreamReadEvent {
  roomId: string;
  userId: string;
  readSeq: number;
  deliveredSeq: number;
}
/** A group's "everyone has received / read up to" moved (ticks). */
export interface ChatStreamGroupReadEvent {
  roomId: string;
  deliveredSeq: number;
  readSeq: number;
}
/** Someone you have a private chat with came online or went away. */
export interface ChatStreamPresenceEvent {
  userId: string;
  online: boolean;
  lastSeenAt: string | null;
}
export interface ChatStreamTypingEvent {
  roomId: string;
  userId: string;
  name: string;
}

export type ChatChangesResponse = z.infer<typeof chatChangesResponseSchema>;
export type ChatMessageListResponse = z.infer<
  typeof chatMessageListResponseSchema
>;

export type ChatReport = z.infer<typeof chatReportSchema>;
export type ChatRestriction = z.infer<typeof chatRestrictionSchema>;

/**
 * Turns a chat message (Markdown, WhatsApp formatting, tables, code fences)
 * into clean single-line plain text for notifications, chat list previews,
 * reply quotes, and search snippets.
 *
 * Written without regex lookbehinds so older Safari (iOS < 16.4) runs it.
 */
export function chatPreviewText(text: string): string {
  if (!text) return "";
  let plain = text
    .replace(/\r\n?/gu, "\n")
    .replace(/```(?:[\w+#.-]+)?[ \t]*\n?([\s\S]*?)(?:```|$)/gu, "$1")
    .replace(
      /^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gmu,
      "",
    )
    .replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gmu, "")
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gmu, (_row, cells: string) =>
      cells
        .split("|")
        .map((cell) => cell.trim())
        .filter(Boolean)
        .join(" · "),
    )
    .replace(/!\[video:\s*([^\]]*)\]\([^)]+\)/giu, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/gu, "$1")
    .replace(/\[([^\]\n]+)\]\((?:[^\s()]+)\)/gu, "$1")
    .replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?)/gmu, "")
    .replace(/^[ \t]*[-*+][ \t]+/gmu, "• ")
    .replace(/`([^`\n]+)`/gu, "$1")
    .replace(/\*\*((?:[^*\n]|\*(?!\*))+)\*\*/gu, "$1")
    .replace(/__((?:[^_\n]|_(?!_))+)__/gu, "$1")
    .replace(/~~([^~\n]+)~~/gu, "$1");

  const inline =
    /(^|[^\p{L}\p{N}_])([*_~])(\S(?:[^\n]*?\S)?)\2(?=$|[^\p{L}\p{N}_])/gu;
  for (let pass = 0; pass < 2; pass += 1) {
    const next = plain.replace(inline, "$1$3");
    if (next === plain) break;
    plain = next;
  }

  return plain
    .replace(/\\([\\`*_{}[\]()#+\-.!>~])/gu, "$1")
    .replace(/\s+/gu, " ")
    .trim();
}
