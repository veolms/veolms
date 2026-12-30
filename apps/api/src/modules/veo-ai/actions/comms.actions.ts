/**
 * What an AI app may change in chats, support and the person's own notices.
 * Among staff it happens at once; what a learner reads or is told of waits
 * for the person's click.
 */
import {
  chatEditMessageRequestSchema,
  chatForwardResponseSchema,
  chatHandleReportRequestSchema,
  chatMemberStateRequestSchema,
  chatReactionRequestSchema,
  createSupportMessageRequestSchema,
  reportStatusSchema,
  supportTicketCategorySchema,
  updateChatProfileRequestSchema,
  updateNotificationPreferencesSchema,
  updateSupportTicketRequestSchema,
  upsertNotificationQuietHoursSchema,
  CHAT_TEAM_ROOM_TITLE_MAX,
  type chatRoomListResponseSchema,
  type chatRoomResponseSchema,
  type chatSendMessageResponseSchema,
  type ChatForwardResponse,
  type ChatMessageListResponse,
  type CourseReportsListResponse,
  type SupportTicketDetail,
} from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { findOnPages } from "../tools/read-job.ts";
import { staffRoom } from "../tools/staff-rooms.ts";
import { isTaskCard } from "../tools/staff-text.ts";
import type { SupportTicketNow } from "../tools/support-ticket.repository.ts";
import type { Call } from "./act-as.ts";
import { defineAction, type LookContext } from "./action.ts";
import { EXAMPLE, id, readCourse } from "./course-looks.ts";

const door = "comms_change";
const refuse = (code: string, message: string, status = 409) =>
  new AppError(status, code, message);

/* -------------------------------------------------------------- chats */

const seq = z.number().int().positive();
const text = chatEditMessageRequestSchema.shape.body;
const inRoom = z.strictObject({ roomId: id });
const ofMessage = inRoom.extend({ seq });
const atMessage = { roomId: EXAMPLE, seq: 12 };
const messagePath = (at: z.infer<typeof ofMessage>) =>
  `/chat/rooms/${at.roomId}/messages/${at.seq}`;

const inStaffRoom = async ({ api, services }: LookContext, roomId: string) =>
  await staffRoom(api, services, roomId);
/** A private chat is called by the other person's name. */
const nameOf = (room: { title: string }) => `"${room.title}"`;

async function messageNow(context: LookContext, at: z.infer<typeof ofMessage>) {
  const room = await inStaffRoom(context, at.roomId);
  const { messages } = (await context.api.get(
    `/chat/rooms/${at.roomId}/messages?around=${at.seq}`,
  )) as ChatMessageListResponse;
  const message = messages.find((one) => one.seq === at.seq);
  if (!message || message.deleted)
    throw refuse("NOT_FOUND", "There is no message with that number.", 404);
  return { room, message };
}

/** Only staff: a learner is added to things by the person, in ProCodrr. */
async function staffOnly(
  { services }: LookContext,
  ids: readonly string[],
): Promise<void> {
  if ((await services.learnersAmong(ids)).size > 0)
    throw refuse("NOT_STAFF", "One of these people is not staff.");
}

const chat = { door, permission: null } as const;
const now = { ...chat, mode: "change" } as const;

const sent = {
  answer: (answers: readonly unknown[]) => ({
    done: true as const,
    seq: (answers.at(-1) as z.infer<typeof chatSendMessageResponseSchema>)
      .message.seq,
  }),
  output: z.object({ done: z.literal(true), seq: z.number() }),
};

const postTeamMessage = defineAction({
  ...now,
  ...sent,
  action: "post_team_message",
  does: "Write in a chat where everyone is staff. onceKey is a new uuid for each message, and the same one when you try it again.",
  example: { roomId: EXAMPLE, text: "Notes are ready.", onceKey: EXAMPLE },
  input: inRoom.extend({ text, replyToSeq: seq.optional(), onceKey: id }),
  look: async (context, { roomId }) => ({
    says: `Write in ${nameOf(await inStaffRoom(context, roomId))}`,
  }),
  calls: ({ roomId, text: body, replyToSeq, onceKey }) => [
    {
      method: "POST",
      path: `/chat/rooms/${roomId}/messages`,
      body: { clientId: onceKey, body, replyToSeq },
    },
  ],
});

const forwardTeamMessage = defineAction({
  ...now,
  action: "forward_team_message",
  does: "Send messages of a staff chat on to other staff chats.",
  example: { roomId: EXAMPLE, seqs: [12], toRoomIds: [EXAMPLE] },
  input: inRoom.extend({
    seqs: z.array(seq).min(1).max(10),
    toRoomIds: z.array(id).min(1).max(5),
  }),
  look: async (context, { roomId, toRoomIds }) => {
    for (const one of [roomId, ...toRoomIds]) await inStaffRoom(context, one);
    return { says: `Forward messages to ${toRoomIds.length} chats` };
  },
  calls: ({ roomId, seqs, toRoomIds }) => [
    {
      method: "POST",
      path: "/chat/forward",
      body: { fromRoomId: roomId, seqs, toRoomIds },
    },
  ],
  // Per chat, so that only what was not sent is tried again.
  answer: ([answer]) => {
    const { results } = answer as ChatForwardResponse;
    return { done: results.every((one) => one.error === null), results };
  },
  output: chatForwardResponseSchema.extend({ done: z.boolean() }),
});

const editMyMessage = defineAction({
  ...now,
  action: "edit_my_message",
  does: "Change the text of this person's own message in a staff chat, soon after it was sent.",
  example: { ...atMessage, text: "Notes are ready to read." },
  input: ofMessage.extend({ text }),
  look: async (context, input) => {
    const { room, message } = await messageNow(context, input);
    if (isTaskCard(message.body))
      throw refuse("HAS_HIDDEN_DETAILS", "This is a task's card, not a text.");
    await context.services.assertShownWhole(message.body);
    return { says: `Change a message in ${nameOf(room)}` };
  },
  calls: (input) => [
    { method: "PATCH", path: messagePath(input), body: { body: input.text } },
  ],
});

const react = defineAction({
  ...now,
  action: "react",
  does: "React to a message in a staff chat with an emoji; null takes it back.",
  example: { ...atMessage, emoji: "👍" as string | null },
  input: ofMessage.extend(chatReactionRequestSchema.shape),
  look: async (context, { roomId }) => ({
    says: `React in ${nameOf(await inStaffRoom(context, roomId))}`,
  }),
  calls: ({ emoji, ...at }) => [
    { method: "PUT", path: `${messagePath(at)}/reaction`, body: { emoji } },
  ],
});

const pin = defineAction({
  ...now,
  action: "pin",
  does: "Pin a message in a staff chat for everyone there, or take the pin off.",
  example: { ...atMessage, pinned: true },
  input: ofMessage.extend({ pinned: z.boolean() }),
  look: async (context, { roomId }) => ({
    says: `Pin in ${nameOf(await inStaffRoom(context, roomId))}`,
  }),
  calls: ({ pinned, ...at }) => [
    { method: pinned ? "PUT" : "DELETE", path: `${messagePath(at)}/pin` },
  ],
});

const deleteMessage = defineAction({
  ...chat,
  mode: "confirm",
  proof: true,
  removes: true,
  action: "delete_message",
  does: "Delete this person's own message in a staff chat, for everyone.",
  example: atMessage,
  input: ofMessage,
  look: async (context, input) => {
    const { room, message } = await messageNow(context, input);
    if (message.sender?.id !== context.actor.id)
      throw refuse("NOT_YOURS", "Only this person's own message.", 403);
    return {
      says: `Delete message ${input.seq} in ${nameOf(room)} for everyone`,
      before: { message: message.body, files: message.attachments.length },
      after: { message: null, files: 0 },
      warning: "This cannot be undone.",
    };
  },
  calls: (input) => [
    { method: "DELETE", path: `${messagePath(input)}?for=everyone` },
  ],
});

const myChatState = defineAction({
  ...chat,
  mode: "live",
  action: "my_chat_state",
  does: "For this person only: mute, archive or pin a chat, leave a team group, or clear it (waits for a Confirm).",
  example: { roomId: EXAMPLE, notifyLevel: "mentions" as const },
  input: inRoom
    .extend({
      ...chatMemberStateRequestSchema.shape,
      clear: z.literal(true).optional(),
      leave: z.literal(true).optional(),
    })
    .refine(
      (input) => Object.values(input).filter((v) => v !== undefined).length > 1,
      "Say what to change.",
    ),
  look: async (_context, { clear }) => ({
    says: clear
      ? "Clear a chat for this person"
      : "Change how a chat is for this person",
    live: clear ?? false,
    warning: "The messages so far are gone for you, for good.",
  }),
  calls: ({ roomId, clear, leave, ...state }) => {
    const path = `/chat/rooms/${roomId}`;
    const calls: Call[] = [];
    if (Object.keys(state).length)
      calls.push({ method: "PATCH", path: `${path}/me`, body: state });
    if (clear) calls.push({ method: "POST", path: `${path}/clear`, body: {} });
    if (leave) calls.push({ method: "POST", path: `${path}/leave` });
    return calls;
  },
});

const team = { ...now, permission: "chat.manage", platformWide: true } as const;
const staffIds = z.array(id).min(1).max(100);

const teamGroupAdd = defineAction({
  ...team,
  action: "team_group_add",
  does: "Make a chat group of staff.",
  example: { title: "Launch", staffIds: [EXAMPLE] },
  input: z.strictObject({
    title: z.string().trim().min(1).max(CHAT_TEAM_ROOM_TITLE_MAX),
    description: z.string().trim().max(1000).optional(),
    staffIds,
  }),
  look: async (context, { title, staffIds: ids }) => {
    await staffOnly(context, ids);
    return { says: `Make the group "${title}"` };
  },
  calls: ({ staffIds: memberIds, ...body }) => [
    { method: "POST", path: "/chat/team-rooms", body: { ...body, memberIds } },
  ],
  answer: ([made]) => ({
    done: true as const,
    roomId: (made as z.infer<typeof chatRoomResponseSchema>).room.id,
  }),
  output: z.object({ done: z.literal(true), roomId: id }),
});

const teamGroupMembers = defineAction({
  ...team,
  action: "team_group_members",
  does: "Add staff to a team group, or take one person out.",
  example: { roomId: EXAMPLE, add: [EXAMPLE] },
  input: inRoom
    .extend({ add: staffIds.optional(), remove: id.optional() })
    .refine((input) => input.add ?? input.remove, "Say who."),
  look: async (context, { add, remove }) => {
    await staffOnly(context, [...(add ?? []), ...(remove ? [remove] : [])]);
    return { says: "Change who is in a team group" };
  },
  calls: ({ roomId, add, remove }) => {
    const path = `/chat/rooms/${roomId}/members`;
    return [
      ...(add
        ? [{ method: "POST" as const, path, body: { userIds: add } }]
        : []),
      ...(remove
        ? [{ method: "DELETE" as const, path: `${path}/${remove}` }]
        : []),
    ];
  },
});

/* ----------------------------------------------- what learners read */

const courseChat = {
  door,
  permission: "chat.moderate",
  mode: "confirm",
} as const;

async function courseRoom({ api }: LookContext, courseId: string) {
  const { rooms } = (await api.get("/chat/rooms")) as z.infer<
    typeof chatRoomListResponseSchema
  >;
  return rooms.find(
    (room) => room.kind === "course" && room.courseId === courseId,
  );
}

const announce = defineAction({
  ...courseChat,
  action: "post_course_announcement",
  does: "Write in the chat of a course. Every learner of the course reads it.",
  example: { courseId: EXAMPLE, text: "The live class is on Friday." },
  input: z.strictObject({ courseId: id, text }),
  look: async (context, { courseId, text: message }) => {
    const [{ course }, room] = await Promise.all([
      readCourse(context, courseId),
      courseRoom(context, courseId),
    ]);
    if (!room)
      throw refuse(
        "NO_COURSE_CHAT",
        "This course has no chat. turn_on_course_chat makes one.",
      );
    return {
      says: `Write in the chat of the course "${course.title}"`,
      object: room.id,
      before: {},
      after: { message },
      warning: "Every learner of this course can read it, and may be told.",
    };
  },
  calls: ({ text: body }, { object }) => [
    {
      method: "POST",
      path: `/chat/rooms/${object}/messages`,
      body: { clientId: crypto.randomUUID(), body },
    },
  ],
});

const turnOnCourseChat = defineAction({
  ...courseChat,
  action: "turn_on_course_chat",
  does: "Give a course its chat group.",
  example: { courseId: EXAMPLE },
  input: z.strictObject({ courseId: id }),
  look: async (context, { courseId }) => {
    const [{ course }, room] = await Promise.all([
      readCourse(context, courseId),
      courseRoom(context, courseId),
    ]);
    if (room && room.status !== "archived")
      throw refuse("ALREADY_ON", "This course has its chat already.");
    return {
      says: `Turn on the chat of the course "${course.title}"`,
      before: { chat: "off" },
      after: { chat: "on" },
      warning: "The learners of this course see it at once.",
    };
  },
  calls: ({ courseId }) => [
    { method: "POST", path: `/chat/courses/${courseId}/room` },
  ],
});

const groupSettings = defineAction({
  ...chat,
  mode: "confirm",
  action: "group_settings",
  does: "Change a group's name (team groups), description, who may write, slow mode, files, private chats, or lock it.",
  example: { roomId: EXAMPLE, postingPolicy: "staff_only" as const },
  input: inRoom
    .extend({
      title: z.string().trim().min(1).max(120).optional(),
      description: z.string().trim().max(1000).nullable().optional(),
      postingPolicy: z.enum(["everyone", "staff_only"]).optional(),
      slowModeSeconds: z.number().int().min(0).max(3600).optional(),
      directMessagesAllowed: z.boolean().optional(),
      attachmentsAllowed: z.boolean().optional(),
      status: z.enum(["active", "locked", "archived"]).optional(),
    })
    .refine(
      (input) => Object.values(input).filter((v) => v !== undefined).length > 1,
      "Say what to change.",
    ),
  look: async ({ api }, { roomId, ...fields }) => {
    const { room } = (await api.get(`/chat/rooms/${roomId}`)) as z.infer<
      typeof chatRoomResponseSchema
    >;
    if (room.kind === "direct")
      throw refuse("NOT_A_GROUP", "This is a private chat, not a group.");
    if (room.kind === "course" && fields.title !== undefined)
      throw refuse("NAMED_AFTER_COURSE", "A course's chat has its name.");
    return {
      says: `Change the settings of the group "${room.title}"`,
      before: {
        title: room.title,
        description: room.description,
        postingPolicy: room.postingPolicy,
        slowModeSeconds: room.slowModeSeconds,
        directMessagesAllowed: room.directMessagesAllowed,
        attachmentsAllowed: room.attachmentsAllowed,
        status: room.status,
      },
      after: fields,
    };
  },
  calls: ({ roomId, ...body }) => [
    { method: "PATCH", path: `/chat/rooms/${roomId}/settings`, body },
  ],
});

/* ------------------------------------------------------ own settings */

const mySettings = defineAction({
  ...now,
  action: "edit_my_settings",
  does: "This person's own chat settings, which notices they get, and their quiet hours.",
  example: { chat: { enterToSend: true } },
  input: z
    .strictObject({
      chat: updateChatProfileRequestSchema.optional(),
      notices: updateNotificationPreferencesSchema.shape.preferences.optional(),
      quietHours: upsertNotificationQuietHoursSchema.optional(),
    })
    .refine(
      (input) => input.chat ?? input.notices ?? input.quietHours,
      "Say what to change.",
    ),
  look: async () => ({ says: "Change this person's own settings" }),
  calls: ({ chat: profile, notices, quietHours }) => [
    ...(profile
      ? [{ method: "PATCH" as const, path: "/chat/me/profile", body: profile }]
      : []),
    ...(notices
      ? [
          {
            method: "PUT" as const,
            path: "/notification-preferences",
            body: { preferences: notices },
          },
        ]
      : []),
    ...(quietHours
      ? [
          {
            method: "PUT" as const,
            path: "/notification-quiet-hours",
            body: quietHours,
          },
        ]
      : []),
  ],
});

const notificationsRead = defineAction({
  ...now,
  action: "notifications_read",
  does: "Mark one of this person's notices as read or archive it; without an id, all are read.",
  example: { notificationId: EXAMPLE },
  input: z
    .strictObject({
      notificationId: id.optional(),
      archive: z.boolean().optional(),
    })
    .refine(
      (input) => !input.archive || input.notificationId,
      "Only one notice at a time can be archived.",
    ),
  look: async () => ({ says: "Mark notices as read" }),
  calls: ({ notificationId, archive }) => [
    notificationId
      ? {
          method: "PATCH",
          path: `/notifications/${notificationId}/${archive ? "archive" : "read"}`,
        }
      : { method: "POST", path: "/notifications/read-all" },
  ],
});

/* ------------------------------------------------------------ support */

const support = {
  door,
  permission: "support.manage",
  platformWide: true,
} as const;
const ofTicket = z.strictObject({ ticketId: id });
const ofTicketMessage = ofTicket.extend({ messageId: id });
const content = createSupportMessageRequestSchema.shape.content;
const messageOfTicket = { ticketId: EXAMPLE, messageId: EXAMPLE };
const ticketPath = (ticketId: string, rest = "") =>
  `/support/tickets/${ticketId}${rest}`;

async function ticketNow({ services }: LookContext, ticketId: string) {
  const ticket = await services.supportTicket(ticketId);
  if (!ticket) throw refuse("NOT_FOUND", "There is no ticket here.", 404);
  return ticket;
}
function messageIn(ticket: SupportTicketNow, messageId: string) {
  const found = ticket.messages.find((one) => one.id === messageId);
  if (!found) throw refuse("NOT_FOUND", "There is no message here.", 404);
  return found;
}
/** Named on our own page only. */
const askedBy = (ticket: SupportTicketNow) =>
  ticket.learner_name
    ? `${ticket.learner_name} (@${ticket.learner_username})`
    : "someone whose account is closed";

const ticketUpdate = defineAction({
  ...support,
  mode: "live",
  action: "ticket_update",
  does: "Change a ticket's status, who works on it, its priority or category. A new status waits for a Confirm: the learner sees it.",
  example: { ticketId: EXAMPLE, priority: "high" as const },
  input: ofTicket
    .extend({
      ...updateSupportTicketRequestSchema.shape,
    })
    .refine(
      (input) => Object.values(input).filter((v) => v !== undefined).length > 1,
      "Say what to change.",
    ),
  look: async (context, { ticketId, assigneeId, ...fields }) => {
    const ticket = await ticketNow(context, ticketId);
    const says = `Change support ticket #${ticket.number}`;
    return {
      says,
      page: `${says} of ${askedBy(ticket)}`,
      live: fields.status !== undefined && fields.status !== ticket.status,
      before: {
        status: ticket.status,
        priority: ticket.priority,
        category: ticket.category,
        worksOnIt: ticket.assignee_id,
        lastMessageAt: ticket.last_message_at.toISOString(),
      },
      after: {
        ...fields,
        ...(assigneeId === undefined ? {} : { worksOnIt: assigneeId }),
      },
      warning: "The learner sees the new status, and is told when it is done.",
    };
  },
  calls: ({ ticketId, ...body }) => [
    { method: "PATCH", path: ticketPath(ticketId), body },
  ],
});

const ticketNote = defineAction({
  ...support,
  mode: "change",
  action: "ticket_note",
  does: "Write a note on a ticket that only the team sees.",
  example: { ticketId: EXAMPLE, text: "Same fault as ticket 12." },
  input: ofTicket.extend({ text: content }),
  look: async (context, { ticketId, text: note }) => {
    const ticket = await ticketNow(context, ticketId);
    if (
      ticket.messages.some(
        (one) =>
          one.internal &&
          one.author_id === context.actor.id &&
          one.content === note,
      )
    )
      throw refuse("ALREADY_THERE", "This note is on the ticket already.");
    return { says: `Write a note on support ticket #${ticket.number}` };
  },
  calls: ({ ticketId, text: note }) => [
    {
      method: "POST",
      path: ticketPath(ticketId, "/messages?as=staff"),
      body: { content: note, internal: true },
    },
  ],
  answer: ([ticket]) => ({
    done: true as const,
    messageId: (ticket as SupportTicketDetail).messages.findLast(
      (one) => one.internal,
    )!.id,
  }),
  output: z.object({ done: z.literal(true), messageId: id }),
});

const ticketNoteEdit = defineAction({
  ...support,
  mode: "change",
  action: "ticket_note_edit",
  does: "Write one of this person's own notes on a ticket anew. The text replaces the old one.",
  example: { ...messageOfTicket, text: "Same fault as ticket 14." },
  input: ofTicketMessage.extend({ text: content }),
  look: async (context, { ticketId, messageId }) => {
    const ticket = await ticketNow(context, ticketId);
    const note = messageIn(ticket, messageId);
    if (!note.internal || note.author_id !== context.actor.id)
      throw refuse("NOT_YOURS", "Only this person's own note.", 403);
    await context.services.assertShownWhole(note.content);
    return { says: `Change a note on support ticket #${ticket.number}` };
  },
  calls: ({ ticketId, messageId, text: note }) => [
    {
      method: "PATCH",
      path: ticketPath(ticketId, `/messages/${messageId}`),
      body: { content: note },
    },
  ],
});

const ticketNotePin = defineAction({
  ...support,
  mode: "change",
  action: "ticket_note_pin",
  does: "Pin a note on a ticket for the team, or take the pin off.",
  example: { ...messageOfTicket, pinned: true },
  input: ofTicketMessage.extend({ pinned: z.boolean() }),
  look: async (context, { ticketId }) => ({
    says: `Pin a note on support ticket #${(await ticketNow(context, ticketId)).number}`,
  }),
  calls: ({ ticketId, messageId, pinned }) => [
    {
      method: "PUT",
      path: ticketPath(ticketId, `/notes/${messageId}/pin`),
      body: { pinned },
    },
  ],
});

const ticketReply = defineAction({
  ...support,
  mode: "confirm",
  action: "ticket_reply",
  does: "Answer the learner of a ticket, and set its status with it if you like. The person reads the text before it goes out.",
  example: { ticketId: EXAMPLE, text: "Please reload the page." },
  input: ofTicket.extend({
    text: content,
    status: createSupportMessageRequestSchema.shape.status,
  }),
  look: async (context, { ticketId, text: reply, status }) => {
    const ticket = await ticketNow(context, ticketId);
    const says = `Answer support ticket #${ticket.number}`;
    return {
      says,
      page: `${says} of ${askedBy(ticket)}`,
      before: {
        status: ticket.status,
        // A new message of theirs may need another answer.
        lastMessageAt: ticket.last_message_at.toISOString(),
      },
      after: { reply, ...(status ? { status } : {}) },
      warning: "The learner is told and reads this text.",
    };
  },
  calls: ({ ticketId, text: reply, status }) => [
    {
      method: "POST",
      path: ticketPath(ticketId, "/messages?as=staff"),
      body: { content: reply, status },
    },
  ],
});

const ticketReplyEdit = defineAction({
  ...support,
  mode: "confirm",
  action: "ticket_reply_edit",
  does: "Change this person's own answer on a ticket. The learner reads the new text.",
  example: { ...messageOfTicket, text: "Please reload the page twice." },
  input: ofTicketMessage.extend({ text: content }),
  look: async (context, { ticketId, messageId, text: reply }) => {
    const ticket = await ticketNow(context, ticketId);
    const old = messageIn(ticket, messageId);
    if (
      old.internal ||
      old.author_role !== "staff" ||
      old.author_id !== context.actor.id
    )
      throw refuse("NOT_YOURS", "Only this person's own answer.", 403);
    const says = `Change an answer on support ticket #${ticket.number}`;
    return {
      says,
      page: `${says} of ${askedBy(ticket)}`,
      before: { reply: old.content },
      after: { reply },
    };
  },
  calls: ({ ticketId, messageId, text: reply }) => [
    {
      method: "PATCH",
      path: ticketPath(ticketId, `/messages/${messageId}`),
      body: { content: reply },
    },
  ],
});

const ticketDeleteMessage = defineAction({
  ...support,
  mode: "confirm",
  proof: true,
  removes: true,
  action: "ticket_delete_message",
  does: "Delete a note or an answer of the team on a ticket.",
  example: messageOfTicket,
  input: ofTicketMessage,
  look: async (context, { ticketId, messageId }) => {
    const ticket = await ticketNow(context, ticketId);
    const message = messageIn(ticket, messageId);
    if (message.author_role !== "staff")
      throw refuse("NOT_OURS", "Only what the team wrote.", 403);
    const what = message.internal ? "a note" : "an answer";
    const says = `Delete ${what} on support ticket #${ticket.number}`;
    return {
      says,
      page: `${says} of ${askedBy(ticket)}`,
      before: { message: message.content, writtenBy: message.author_name },
      after: { message: null },
      warning: `This cannot be undone.${message.internal ? "" : " The learner sees that an answer was deleted."}`,
    };
  },
  calls: ({ ticketId, messageId }) => [
    { method: "DELETE", path: ticketPath(ticketId, `/messages/${messageId}`) },
  ],
});

const routing = z.strictObject({
  category: supportTicketCategorySchema,
  staffIds: z.array(id).max(20),
});
const supportRouting = defineAction({
  ...support,
  mode: "change",
  action: "support_routing",
  does: "Say who gets new tickets of a category. The list replaces the old one; an empty list is nobody.",
  example: { category: "video" as const, staffIds: [EXAMPLE] },
  input: routing,
  look: async (_context, { category }) => ({
    says: `Say who gets tickets about ${category}`,
  }),
  calls: ({ category, staffIds: userIds }) => [
    {
      method: "PUT",
      path: `/support/admin/routes/${category}`,
      body: { userIds },
    },
  ],
});

/* ------------------------------------------------------------ reports */

const reportHandled = defineAction({
  ...now,
  action: "report_handled",
  does: "Close a report about a chat message: something was done, or not needed.",
  example: { reportId: EXAMPLE, status: "dismissed" as const },
  input: chatHandleReportRequestSchema.extend({ reportId: id }),
  look: async () => ({ says: "Close a report about a chat message" }),
  calls: ({ reportId, status }) => [
    { method: "PATCH", path: `/chat/reports/${reportId}`, body: { status } },
  ],
});

const moderationReportStatus = defineAction({
  door,
  permission: "discussion.moderate",
  mode: "confirm",
  action: "moderation_report_status",
  does: "Answer a report about a comment or question of a course. Who reported it is told.",
  example: {
    courseId: EXAMPLE,
    reportId: EXAMPLE,
    status: "dismissed" as const,
  },
  input: z.strictObject({
    courseId: id,
    reportId: id,
    status: reportStatusSchema.exclude(["pending"]),
  }),
  look: async (context, { courseId, reportId, status }) => {
    const { course } = await readCourse(context, courseId);
    const report = await findOnPages(
      context.api,
      `/courses/${courseId}/moderation/reports`,
      {},
      (page) => (page as CourseReportsListResponse).reports,
      (one) => one.id === reportId,
    );
    if (!report)
      throw refuse("NOT_FOUND", "This course has no such report.", 404);
    return {
      says: `Answer a report in the course "${course.title}" with "${status}"`,
      before: { status: report.status },
      after: { status },
      warning: "The learner who reported it is told.",
    };
  },
  calls: ({ courseId, reportId, status }) => [
    {
      method: "POST",
      path: `/courses/${courseId}/moderation/reports/${reportId}/status`,
      body: { status },
    },
  ],
});

export const COMMS_ACTIONS = [
  postTeamMessage,
  forwardTeamMessage,
  editMyMessage,
  react,
  pin,
  deleteMessage,
  myChatState,
  teamGroupAdd,
  teamGroupMembers,
  announce,
  turnOnCourseChat,
  groupSettings,
  mySettings,
  notificationsRead,
  ticketUpdate,
  ticketNote,
  ticketNoteEdit,
  ticketNotePin,
  ticketReply,
  ticketReplyEdit,
  ticketDeleteMessage,
  supportRouting,
  reportHandled,
  moderationReportStatus,
];
