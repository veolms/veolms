/** Team chats, support and notices for an AI app: no word a learner wrote. */
import {
  type chatRoomListResponseSchema,
  type chatRestrictionListResponseSchema,
  type chatReportListResponseSchema,
  chatProfileSchema,
  chatReportStatusSchema,
  chatRestrictionTypeSchema,
  chatRoomKindSchema,
  notificationCategorySchema,
  notificationPreferencesResponseSchema,
  notificationSummarySchema,
  reportStatusSchema,
  supportAdminStatsResponseSchema,
  supportPrioritySchema,
  supportRoutesResponseSchema,
  supportTicketCategorySchema,
  supportTicketKindSchema,
  supportTicketStatusSchema,
  type ChatMessage,
  type ChatMessageListResponse,
  type ChatMessageSearchResponse,
  type CourseReportsListResponse,
  type NotificationListResponse,
  type SupportAdminListResponse,
  type SupportTeamResponse,
} from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { queryOf, readsBehind } from "./read-job.ts";
import { staffRoom } from "./staff-rooms.ts";
import { withoutTaskTitle } from "./staff-text.ts";

const defineRead = readsBehind("comms_read");

const EXAMPLE = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
const id = z.uuid();
const time = z.string();
const nothing = z.strictObject({});
const cursor = z.string().max(512).optional();
const nextCursor = z.string().nullable();

const messageRow = z.object({
  seq: z.number(),
  staffId: id.nullable(),
  staffName: z.string().nullable(),
  text: z.string().nullable(),
  /** Why there is no text. */
  hidden: z.enum(["learner", "forwarded", "deleted"]).nullable(),
  files: z.number(),
  replyToSeq: z.number().nullable(),
  pinned: z.boolean(),
  edited: z.boolean(),
  createdAt: time,
});

/** A forwarded text may be a learner's; so may one of a person who was staff
 * when they wrote it and is a learner now. */
function rowOf(message: ChatMessage, learners: ReadonlySet<string>) {
  const { sender } = message;
  const hidden = message.deleted
    ? "deleted"
    : !sender || learners.has(sender.id)
      ? "learner"
      : message.forwarded
        ? "forwarded"
        : null;
  const byStaff = hidden !== "learner" && sender && !learners.has(sender.id);
  return {
    ...message,
    staffId: byStaff ? sender.id : null,
    staffName: byStaff ? sender.name : null,
    text: hidden ? null : withoutTaskTitle(message.body),
    hidden,
    files: message.attachments.length,
    // A number means nothing when the answer is to another chat's message.
    replyToSeq: message.replyTo?.roomId ? null : (message.replyTo?.seq ?? null),
    edited: message.editedAt !== null,
  };
}

export const COMMS_READS = [
  defineRead({
    action: "chats",
    does: "This person's chats: course groups, team groups and private ones, with what is unread. No messages.",
    example: {},
    input: nothing,
    output: z.object({
      chats: z.array(
        z.object({
          roomId: id,
          kind: chatRoomKindSchema,
          title: z.string().nullable(),
          courseId: id.nullable(),
          staffId: id.nullable(),
          staffName: z.string().nullable(),
          learnerId: id.nullable(),
          unreadCount: z.number(),
          canPost: z.boolean(),
          lastMessageAt: time.nullable(),
        }),
      ),
    }),
    permission: null,
    read: async (api, _input, { services }) => {
      const { rooms } = (await api.get("/chat/rooms")) as z.infer<
        typeof chatRoomListResponseSchema
      >;
      const learners = await services.learnersAmong(
        rooms.flatMap((room) => room.peer?.id ?? []),
      );
      return {
        chats: rooms
          .filter((room) => !room.notices)
          .map((room) => {
            const isLearner = room.peer && learners.has(room.peer.id);
            const staff = isLearner ? null : room.peer;
            return {
              ...room,
              roomId: room.id,
              // A private chat's title is the other person's name.
              title: room.kind === "direct" ? null : room.title,
              staffId: staff?.id ?? null,
              staffName: staff?.name ?? null,
              learnerId: isLearner ? room.peer!.id : null,
              canPost: room.me.canPost,
            };
          }),
      };
    },
  }),
  defineRead({
    action: "team_messages",
    does: "Messages of a chat where everyone is staff, newest page first; before gives older ones, search gives the newest that hold these words. Chats with learners in them are refused.",
    example: { roomId: EXAMPLE },
    input: z
      .strictObject({
        roomId: id,
        before: z.number().int().positive().optional(),
        search: z.string().trim().min(2).max(100).optional(),
      })
      .refine((input) => !(input.before && input.search), {
        message: "Give before or search, not both.",
      }),
    output: z.object({
      messages: z.array(messageRow),
      hasMoreBefore: z.boolean(),
    }),
    permission: null,
    read: async (api, { roomId, before, search }, { services }) => {
      await staffRoom(api, services, roomId);
      const page = search
        ? {
            ...((await api.get(
              `/chat/rooms/${roomId}/search${queryOf({ q: search })}`,
            )) as ChatMessageSearchResponse),
            hasMoreBefore: false,
          }
        : ((await api.get(
            `/chat/rooms/${roomId}/messages${queryOf({ before, limit: 50 })}`,
          )) as ChatMessageListResponse);
      // "Meera joined the group" is a message of the chat itself.
      const messages = page.messages.filter((one) => one.kind === "text");
      const learners = await services.learnersAmong(
        messages.flatMap((one) => one.sender?.id ?? []),
      );
      const rows = [];
      for (const one of messages) {
        const row = rowOf(one, learners);
        // Found by words that are hidden here: that would give them away.
        if (
          search &&
          (row.text !== one.body ||
            !(await services.assertShownWhole(one.body).then(
              () => true,
              () => false,
            )))
        )
          continue;
        rows.push(row);
      }
      return { hasMoreBefore: page.hasMoreBefore, messages: rows };
    },
  }),
  defineRead({
    action: "notifications",
    does: "This person's notices: which kind, when, and whether read. Their text is in ProCodrr, it often names learners.",
    example: { unread: true },
    input: z.strictObject({ unread: z.boolean().optional(), cursor }),
    output: z.object({
      items: z.array(
        z.object({
          id,
          type: z.string(),
          category: notificationCategorySchema,
          readAt: time.nullable(),
          createdAt: time,
        }),
      ),
      nextCursor,
      summary: notificationSummarySchema,
    }),
    permission: null,
    read: async (api, input) => {
      const [page, summary] = await Promise.all([
        api.get(
          `/notifications${queryOf({ ...input, limit: 50 })}`,
        ) as Promise<NotificationListResponse>,
        api.get("/notifications/summary"),
      ]);
      return { ...page, summary };
    },
  }),
  defineRead({
    action: "my_settings",
    does: "This person's own chat and notice settings, and their quiet hours.",
    example: {},
    input: nothing,
    output: z.object({
      chat: chatProfileSchema,
      notices: notificationPreferencesResponseSchema.shape.preferences,
      quietHours: z
        .object({
          enabled: z.boolean(),
          timezone: z.string(),
          startTime: z.string(),
          endTime: z.string(),
        })
        .nullable(),
    }),
    permission: null,
    read: async (api) => {
      const [profile, notices, quiet] = (await Promise.all([
        api.get("/chat/me/profile"),
        api.get("/notification-preferences"),
        api.get("/notification-quiet-hours"),
      ])) as [
        z.infer<typeof chatProfileSchema>,
        z.infer<typeof notificationPreferencesResponseSchema>,
        { schedule: unknown },
      ];
      return {
        chat: profile,
        notices: notices.preferences,
        quietHours: quiet.schedule,
      };
    },
  }),
  defineRead({
    action: "support_inbox",
    does: "The support queue: number, kind, status, who has it. What the learner wrote is in ProCodrr only.",
    example: { kind: "problem" as const, status: "open" as const },
    input: z.strictObject({
      kind: supportTicketKindSchema,
      status: supportTicketStatusSchema.optional(),
      category: supportTicketCategorySchema.optional(),
      assignee: z.union([z.enum(["me", "none"]), id]).optional(),
      cursor,
    }),
    output: z.object({
      tickets: z.array(
        z.object({
          ticketId: id,
          number: z.number(),
          category: supportTicketCategorySchema,
          status: supportTicketStatusSchema,
          priority: supportPrioritySchema.nullable(),
          rating: z.number().nullable(),
          staffId: id.nullable(),
          staffName: z.string().nullable(),
          unread: z.boolean(),
          replyCount: z.number(),
          createdAt: time,
          lastMessageAt: time,
        }),
      ),
      nextCursor,
      totalCount: z.number(),
    }),
    permission: "support.read",
    platformWide: true,
    read: async (api, input) => {
      const page = (await api.get(
        `/support/admin/tickets${queryOf({ ...input, limit: 50 })}`,
      )) as SupportAdminListResponse;
      return {
        ...page,
        tickets: page.tickets.map((ticket) => ({
          ...ticket,
          ticketId: ticket.id,
          staffId: ticket.assignee?.id ?? null,
          staffName: ticket.assignee?.name ?? null,
        })),
      };
    },
  }),
  defineRead({
    action: "open_ticket",
    does: "One ticket: how it stands, and who wrote on it when, with the ids of the team's messages. The texts are in ProCodrr only.",
    example: { ticketId: EXAMPLE },
    input: z.strictObject({ ticketId: id }),
    output: z.object({
      number: z.number(),
      kind: supportTicketKindSchema,
      category: supportTicketCategorySchema,
      status: supportTicketStatusSchema,
      priority: supportPrioritySchema.nullable(),
      staffId: id.nullable(),
      staffName: z.string().nullable(),
      createdAt: time,
      messages: z.array(
        z.object({
          messageId: id,
          from: z.enum(["staff", "learner"]),
          staffName: z.string().nullable(),
          internal: z.boolean(),
          pinned: z.boolean(),
          createdAt: time,
        }),
      ),
    }),
    permission: "support.read",
    platformWide: true,
    read: async (_api, { ticketId }, { services }) => {
      const ticket = await services.supportTicket(ticketId);
      if (!ticket)
        throw new AppError(404, "NOT_FOUND", "There is no ticket here.");
      // Who left the team since is a learner now, and is not named.
      const learners = await services.learnersAmong(
        [
          ticket.assignee_id,
          ...ticket.messages.map((one) => one.author_id),
        ].filter((one) => one !== null),
      );
      const isStaff = (one: string | null) =>
        one !== null && !learners.has(one);
      const assigned = isStaff(ticket.assignee_id);
      return {
        ...ticket,
        number: Number(ticket.number),
        staffId: assigned ? ticket.assignee_id : null,
        staffName: assigned ? ticket.assignee_name : null,
        createdAt: ticket.created_at.toISOString(),
        messages: ticket.messages.map((one) => ({
          ...one,
          messageId: one.id,
          from: one.author_role === "staff" ? "staff" : "learner",
          staffName:
            one.author_role === "staff" && isStaff(one.author_id)
              ? one.author_name
              : null,
          createdAt: one.created_at.toISOString(),
        })),
      };
    },
  }),
  defineRead({
    action: "support_stats",
    does: "How many support tickets are open, waiting and resolved, and how learners rate.",
    example: {},
    input: nothing,
    output: supportAdminStatsResponseSchema,
    permission: "support.read",
    platformWide: true,
    read: (api) => api.get("/support/admin/stats"),
  }),
  defineRead({
    action: "support_team",
    does: "Who answers support, how much each has open, and who gets which kind of ticket.",
    example: {},
    input: nothing,
    output: z.object({
      members: z.array(
        z.object({
          staffId: id,
          staffName: z.string(),
          roleLabel: z.string(),
          openReports: z.number(),
          openFeedback: z.number(),
        }),
      ),
      routes: z.array(
        z.object({
          category: supportTicketCategorySchema,
          staffIds: z.array(id),
        }),
      ),
    }),
    permission: "support.manage",
    platformWide: true,
    read: async (api) => {
      const [{ members }, { routes }] = (await Promise.all([
        api.get("/support/admin/team"),
        api.get("/support/admin/routes"),
      ])) as [SupportTeamResponse, z.infer<typeof supportRoutesResponseSchema>];
      return {
        members: members.map((one) => ({
          ...one,
          staffId: one.id,
          staffName: one.name,
        })),
        routes: routes.map((one) => ({ ...one, staffIds: one.userIds })),
      };
    },
  }),
  defineRead({
    action: "chat_reports",
    does: "Reported chat messages: why, and whether handled. The message is in ProCodrr only.",
    example: { status: "open" as const },
    input: z.strictObject({
      status: chatReportStatusSchema.optional(),
      cursor,
    }),
    output: z.object({
      reports: z.array(
        z.object({
          reportId: id,
          roomId: id,
          roomKind: chatRoomKindSchema,
          reason: z.string(),
          reportCount: z.number(),
          status: chatReportStatusSchema,
          createdAt: time,
        }),
      ),
      nextCursor,
    }),
    permission: null,
    read: async (api, input) => {
      const page = (await api.get(
        `/chat/reports${queryOf({ ...input, limit: 50 })}`,
      )) as z.infer<typeof chatReportListResponseSchema>;
      return {
        ...page,
        reports: page.reports.map((one) => ({ ...one, reportId: one.id })),
      };
    },
  }),
  defineRead({
    action: "moderation_reports",
    does: "Reported comments and questions of one course: why, and whether handled.",
    example: { courseId: EXAMPLE },
    input: z.strictObject({
      courseId: id,
      status: reportStatusSchema.optional(),
      cursor,
    }),
    output: z.object({
      reports: z.array(
        z.object({
          reportId: id,
          targetType: z.string(),
          reason: z.string(),
          status: reportStatusSchema,
          createdAt: time,
        }),
      ),
      nextCursor,
      totalCount: z.number().optional(),
    }),
    permission: "discussion.moderate",
    read: async (api, { courseId, ...input }) => {
      const page = (await api.get(
        `/courses/${courseId}/moderation/reports${queryOf({ ...input, limit: 50 })}`,
      )) as CourseReportsListResponse;
      return {
        ...page,
        reports: page.reports.map((one) => ({ ...one, reportId: one.id })),
      };
    },
  }),
  defineRead({
    action: "chat_restrictions",
    does: "Learners who may not write in chats now, as codes, and until when.",
    example: {},
    input: z.strictObject({ roomId: id.optional() }),
    output: z.object({
      restrictions: z.array(
        z.object({
          restrictionId: id,
          learnerId: id,
          roomId: id.nullable(),
          type: chatRestrictionTypeSchema,
          until: time.nullable(),
        }),
      ),
    }),
    permission: null,
    read: async (api, { roomId }) => {
      const { restrictions } = (await api.get(
        `/chat/restrictions${queryOf({ roomId, platform: roomId ? undefined : true, active: true })}`,
      )) as z.infer<typeof chatRestrictionListResponseSchema>;
      return {
        restrictions: restrictions.map((one) => ({
          ...one,
          restrictionId: one.id,
          learnerId: one.user.id,
        })),
      };
    },
  }),
];
