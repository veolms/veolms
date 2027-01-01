import { z } from "zod";

import { sendWhatsAppTemplateRequestSchema } from "./whatsapp-marketing.ts";

/**
 * WhatsApp conversations in Chat: everyone who wrote to the academy's
 * WhatsApp number, answered by staff holding `whatsapp.answer`. They are
 * kept apart from the academy's own chats (`chat.ts`): a learner never sees
 * one there. One inbox for the whole team, so reading a conversation reads
 * it for everyone, as on WhatsApp's own linked devices.
 */

/** Meta's limit for a text message. */
export const WHATSAPP_CHAT_TEXT_MAX = 4096;
/** How long after a person's last message we may write freely (Meta). */
export const WHATSAPP_REPLY_WINDOW_HOURS = 24;
export const WHATSAPP_CHATS_PAGE_SIZE = 30;
export const WHATSAPP_CHAT_MESSAGES_PAGE_SIZE = 50;

const dateTime = z.iso.datetime({ offset: true });

export const WHATSAPP_CHAT_MESSAGE_TYPES = [
  "text",
  /** A tapped quick reply. */
  "button",
  /** One of our approved templates. */
  "template",
  "image",
  "video",
  "audio",
  "document",
  "sticker",
  "location",
  "contacts",
  /** Something WhatsApp does not pass on to businesses, or we don't know. */
  "unsupported",
] as const;
export const whatsAppChatMessageTypeSchema = z.enum(
  WHATSAPP_CHAT_MESSAGE_TYPES,
);
export type WhatsAppChatMessageType = z.infer<
  typeof whatsAppChatMessageTypeSchema
>;

export const whatsAppChatMessageStatusSchema = z.enum([
  /** On its way to WhatsApp. */
  "pending",
  "sent",
  "delivered",
  "read",
  "failed",
  /** Theirs. */
  "received",
]);
export type WhatsAppChatMessageStatus = z.infer<
  typeof whatsAppChatMessageStatusSchema
>;

const staffMember = z.object({
  id: z.uuid(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
});

export const whatsAppChatMessageSchema = z.object({
  id: z.uuid(),
  direction: z.enum(["incoming", "outgoing"]),
  type: whatsAppChatMessageTypeSchema,
  /** The words; a file's caption; null when there are none. */
  text: z.string().nullable(),
  /** The file's own name, for a document. */
  fileName: z.string().nullable(),
  templateName: z.string().nullable(),
  status: whatsAppChatMessageStatusSchema,
  /** Why it failed, for staff. */
  error: z.string().nullable(),
  /** The staff member who wrote it; null for campaigns and for theirs. */
  sentBy: staffMember.nullable(),
  /** The writer's own id for it, to match what it already shows. */
  clientId: z.uuid().nullable(),
  at: dateTime,
});
export type WhatsAppChatMessage = z.infer<typeof whatsAppChatMessageSchema>;

export const whatsAppChatSchema = z.object({
  id: z.uuid(),
  /** The student's name, else their WhatsApp name, else the number. */
  name: z.string(),
  /** E.164. */
  phoneNo: z.string(),
  /** What they call themselves on WhatsApp. */
  profileName: z.string().nullable(),
  /**
   * The account with this verified number. WhatsApp never gives a business
   * the person's own picture, so the account's is shown.
   */
  student: z
    .object({
      id: z.uuid(),
      name: z.string(),
      username: z.string().nullable(),
      avatarUrl: z.string().nullable(),
    })
    .nullable(),
  lastMessage: whatsAppChatMessageSchema
    .pick({
      id: true,
      direction: true,
      type: true,
      text: true,
      fileName: true,
      templateName: true,
      status: true,
      at: true,
    })
    .nullable(),
  /** Theirs since anyone on the team last looked. */
  unreadCount: z.number().int().nonnegative(),
  /** Until when we may write freely; null or past: only a template. */
  replyUntil: dateTime.nullable(),
  /** They asked for no more offers: marketing templates are refused. */
  stoppedOffers: z.boolean(),
});
export type WhatsAppChat = z.infer<typeof whatsAppChatSchema>;

/** Unanswered: the last message is theirs. */
export const WHATSAPP_CHAT_FILTERS = ["all", "unread", "unanswered"] as const;
export type WhatsAppChatFilter = (typeof WHATSAPP_CHAT_FILTERS)[number];

export const whatsAppChatListQuerySchema = z.object({
  filter: z.enum(WHATSAPP_CHAT_FILTERS).default("all"),
  /** A name, @username or number. */
  search: z.string().trim().max(100).optional(),
  cursor: z.string().max(200).optional(),
});
export type WhatsAppChatListQuery = z.infer<typeof whatsAppChatListQuerySchema>;

/** Newest first. */
export const whatsAppChatListResponseSchema = z.object({
  chats: z.array(whatsAppChatSchema),
  nextCursor: z.string().nullable(),
});
export type WhatsAppChatListResponse = z.infer<
  typeof whatsAppChatListResponseSchema
>;

/** For the badge on Chat. */
export const whatsAppChatSummarySchema = z.object({
  unreadChats: z.number().int().nonnegative(),
});
export type WhatsAppChatSummary = z.infer<typeof whatsAppChatSummarySchema>;

export const whatsAppChatParamsSchema = z.object({ id: z.uuid() });

/**
 * Opens the chat with a number, to write to someone new. Nothing is sent, and
 * it joins the list with its first message.
 */
export const startWhatsAppChatRequestSchema = z.object({
  /** With the country code: +919876543210. */
  phoneNo: z
    .string()
    .regex(
      /^\+[1-9]\d{7,14}$/u,
      "Enter a valid mobile number with its country code.",
    ),
});
export type StartWhatsAppChatRequest = z.input<
  typeof startWhatsAppChatRequestSchema
>;

export const whatsAppChatMessagesQuerySchema = z.object({
  /** Older than this page. */
  cursor: z.string().max(200).optional(),
});
/** Newest first. */
export const whatsAppChatMessagesResponseSchema = z.object({
  messages: z.array(whatsAppChatMessageSchema),
  nextCursor: z.string().nullable(),
});
export type WhatsAppChatMessagesResponse = z.infer<
  typeof whatsAppChatMessagesResponseSchema
>;

export const sendWhatsAppChatMessageRequestSchema = z.object({
  /** Sent again with the same id, a message goes out once. */
  clientId: z.uuid(),
  text: z.string().trim().min(1).max(WHATSAPP_CHAT_TEXT_MAX),
});
export type SendWhatsAppChatMessageRequest = z.input<
  typeof sendWhatsAppChatMessageRequestSchema
>;

export const sendWhatsAppChatTemplateRequestSchema =
  sendWhatsAppTemplateRequestSchema.omit({ phoneNo: true }).extend({
    clientId: z.uuid(),
    templateId: z.uuid(),
  });
export type SendWhatsAppChatTemplateRequest = z.input<
  typeof sendWhatsAppChatTemplateRequestSchema
>;

export const whatsAppChatMessageResponseSchema = z.object({
  message: whatsAppChatMessageSchema,
});

/** `unread: true` puts it back among the unread ones. */
export const readWhatsAppChatRequestSchema = z.object({
  unread: z.boolean().default(false),
});
export type ReadWhatsAppChatRequest = z.input<
  typeof readWhatsAppChatRequestSchema
>;

export const whatsAppChatResponseSchema = z.object({
  chat: whatsAppChatSchema,
});
export type WhatsAppChatResponse = z.infer<typeof whatsAppChatResponseSchema>;
