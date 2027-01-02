import { inProcessCaller } from "../../middlewares/in-process-caller.ts";
import { extname } from "node:path";
import type { Readable } from "node:stream";

import {
  CHAT_UPLOAD_CODE_EXTENSIONS,
  CHAT_UPLOAD_MIME_TYPES,
  SUPPORT_ATTACHMENT_MAX_BYTES,
  supportStatusFitsKind,
  type CreateSupportMessageRequest,
  type CreateSupportTicketRequest,
  type SupportAdminListQuery,
  type SupportAdminListResponse,
  type SupportAdminStatsResponse,
  type SupportAttachment,
  type SupportTicketCategory,
  type SupportTicketDetail,
  type SupportTicketKind,
  type SupportTicketListResponse,
  type SupportTicketStatus,
  type UpdateSupportTicketRequest,
  type UpdateSupportTicketResponse,
} from "@veolms/contracts";
import {
  VEO_AGENT_USER_ID,
  type Database,
  type DatabaseExecutor,
  type SupportTicketPriority,
} from "@veolms/database";
import type { Kysely, Transaction } from "kysely";

import { httpError } from "../../lib/errors.ts";
import { isCursorUuid } from "../../lib/keyset.ts";
import { createOutboxService } from "../../events/outbox.service.ts";
import type { AppServices } from "../../services/index.ts";
import {
  hasAcademyPermission,
  listPlatformPermissionHolders,
} from "../authorization/index.ts";
import { displayAvatarUrl } from "../avatars/index.ts";
import {
  DISCUSSION_DEFAULT_EXTENSION_FOR_MIME,
  createDiscussionUploadStore,
  isAllowedExtensionForMimeType,
} from "../discussion-uploads/index.ts";
import { createStorageGuard } from "../storage/index.ts";
import { dropCorrections } from "../veo-agent/index.ts";
import { veoAgentName } from "../veo-agent/veo-agent.profile.ts";
import * as staffRepository from "./support-staff.repository.ts";
import {
  areRepeats,
  listRepeats,
  markRepeatsRead,
  playerReportText,
} from "./support-repeats.ts";
import { areaPeople, manyLikeIt, routeTicket } from "./support-routing.ts";
import * as supportRepository from "./support.repository.ts";
import { insertEvent } from "./support-staff.repository.ts";
import { developerTaskOf } from "./support-developer-task.ts";
import {
  createSupportStaffService,
  isFinishedStatus,
  type FinishedTicket,
} from "./support-staff.service.ts";
import { iso, markdownToPlainText, snippetFrom } from "./support.text.ts";

/** The list shows a message whole: up to 12 lines on a phone, then dots. */
const ROW_TEXT_LENGTH = 1_000;
const OBJECT_PREFIX = "protected/support-uploads";
const DAILY_UPLOAD_BYTES = 500 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface IncomingSupportFile {
  filename: string;
  mimetype: string;
  stream: Readable;
  isTruncated: () => boolean;
  /** Read once the file is stored: fields sent after the file are parsed
   * only then. */
  dimensions: () => { width: number | null; height: number | null };
}

function titleFrom(plainText: string, fallback: string): string {
  const firstLine =
    plainText
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean) ?? "";
  if (!firstLine) return fallback;
  return firstLine.length > 120
    ? `${firstLine.slice(0, 117).trimEnd()}…`
    : firstLine;
}

const ticketNotFound = () =>
  httpError(404, "SUPPORT_TICKET_NOT_FOUND", "We couldn't find this.");

function attachmentUrl(id: string): string {
  return `/support/attachments/${id}`;
}

function presentAttachment(row: {
  id: string;
  file_name: string;
  mime_type: string;
  file_size: string | number;
  width: number | null;
  height: number | null;
}): SupportAttachment {
  return {
    id: row.id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size),
    width: row.width,
    height: row.height,
    url: attachmentUrl(row.id),
  };
}

/** Several values of a filter or, from older pages, the single one. */
function choice<Value>(
  values: readonly Value[] | undefined,
  mode: "include" | "exclude" | undefined,
  single: Value | undefined,
) {
  if (values) return { values, exclude: mode === "exclude" };
  return single === undefined
    ? undefined
    : { values: [single], exclude: false };
}

function encodeCursor(row: { id: string; created_at: Date }): string {
  return Buffer.from(
    JSON.stringify({ id: row.id, t: row.created_at.toISOString() }),
  ).toString("base64url");
}

function decodeCursor(
  cursor: string | undefined,
): { id: string; createdAt: Date } | null {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as { id?: unknown; t?: unknown };
    const createdAt = new Date(String(parsed.t));
    if (isCursorUuid(parsed.id) && !Number.isNaN(createdAt.getTime())) {
      return { id: parsed.id, createdAt };
    }
  } catch {
    // Falls through to the error below.
  }
  throw httpError(400, "INVALID_CURSOR", "This page link is not valid.");
}

/**
 * Voice messages and recordings: the audio types chat takes (its list types
 * this one, so they cannot drift apart) and the extension each is kept under.
 */
const AUDIO_EXTENSIONS: Record<
  (typeof CHAT_UPLOAD_MIME_TYPES.audio)[number],
  string
> = {
  "audio/webm": ".weba",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/aac": ".aac",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
};

const isSupportAudio = (mimeType: string) =>
  Object.hasOwn(AUDIO_EXTENSIONS, mimeType);

/** Files chat takes and discussions do not, with the name each is kept under. */
const CHAT_ONLY_EXTENSIONS: Record<string, string> = {
  "video/x-matroska": ".mkv",
  "application/zip": ".zip",
  // Code and anything unknown: only ever downloaded, never shown in a page.
  "application/octet-stream": ".bin",
};

const isSupportType = (mimeType: string) =>
  Object.values(CHAT_UPLOAD_MIME_TYPES).some((types) =>
    (types as readonly string[]).includes(mimeType),
  );

/**
 * The type a file is kept and served as. Browsers name ZIP and code files
 * differently, and some of those names (SVG, HTML, JavaScript) would run in
 * a page, so code goes by its extension and becomes a plain download.
 */
function supportTypeOf(fileName: string, mimeType: string): string {
  // Without codec parameters: "audio/webm;codecs=opus" is "audio/webm".
  const type = mimeType.split(";")[0]!.trim().toLowerCase();
  const extension = extname(fileName).slice(1).toLowerCase();
  if ((CHAT_UPLOAD_CODE_EXTENSIONS as readonly string[]).includes(extension)) {
    return "application/octet-stream";
  }
  if (extension === "zip") return "application/zip";
  return ZIP_TYPES.has(type) ? "application/zip" : type;
}
const ZIP_TYPES = new Set([
  "application/zip",
  "application/x-zip",
  "application/x-zip-compressed",
]);

function resolveExtension(fileName: string, mimeType: string): string {
  if (isSupportAudio(mimeType)) {
    return AUDIO_EXTENSIONS[mimeType as keyof typeof AUDIO_EXTENSIONS];
  }
  const chatOnly = CHAT_ONLY_EXTENSIONS[mimeType];
  if (chatOnly) return chatOnly;
  const ext = extname(fileName).toLowerCase();
  if (ext && isAllowedExtensionForMimeType(mimeType, ext)) return ext;
  return DISCUSSION_DEFAULT_EXTENSION_FOR_MIME[mimeType] ?? "";
}

/**
 * Support: learners report problems and send feedback, and talk with the
 * team about them. Staff need `support.read` to see everyone's, and
 * `support.manage` to answer and change a status.
 */
export function createSupportService({
  database,
  services,
  onTicketFinished,
}: {
  database: Kysely<Database>;
  services: AppServices;
  /**
   * Called after the team finishes someone else's ticket; answers whether
   * its sender got a message. Must not throw.
   */
  onTicketFinished?: (ticket: FinishedTicket) => Promise<boolean | undefined>;
}) {
  const outbox = createOutboxService();
  const staff = createSupportStaffService({ database });
  const storageGuard = createStorageGuard();
  const uploadStore = createDiscussionUploadStore(services.storage, {
    objectPrefix: OBJECT_PREFIX,
    diskDirectory: `${process.cwd()}/.data/support-uploads`,
    alsoAccepts: isSupportType,
  });

  function fileNameOf(storageKey: string): string {
    return storageKey.slice(OBJECT_PREFIX.length + 1);
  }

  async function canRead(userId: string) {
    return await hasAcademyPermission(database, userId, "support.read");
  }

  async function canManage(userId: string) {
    return await hasAcademyPermission(database, userId, "support.manage");
  }

  /**
   * The ticket, if the viewer may see it: its sender, or support staff.
   * Staff who sent it themselves see it as the sender unless they ask to
   * see it as the team.
   */
  async function loadVisibleTicket(
    viewerId: string,
    ticketId: string,
    asStaff = false,
  ) {
    const ticket = await supportRepository.findTicket(database, ticketId);
    if (!ticket) {
      throw httpError(
        404,
        "SUPPORT_TICKET_NOT_FOUND",
        "We couldn't find this.",
      );
    }
    const isOwner = ticket.user_id === viewerId;
    const isStaff = (asStaff || !isOwner) && (await canRead(viewerId));
    if (!isOwner && !isStaff) {
      throw httpError(
        404,
        "SUPPORT_TICKET_NOT_FOUND",
        "We couldn't find this.",
      );
    }
    return { ticket, isStaff };
  }

  interface CreateTicketOptions {
    /** For the agent only: it is no part of the HTTP body. */
    priority?: SupportTicketPriority | null;
    /** Make the ticket without a file that is no longer there. */
    withoutMissingFiles?: boolean;
    /** The team member whose message it answers, who hears of it. */
    tell?: string | undefined;
    /** A title of its own; without one it is the first line. */
    title?: string;
    /** The card it is made from. */
    veoProposalId?: string;
  }

  async function createTicket(
    userId: string,
    body: CreateSupportTicketRequest,
    options: CreateTicketOptions = {},
  ) {
    return await database
      .transaction()
      .execute((trx) => createTicketIn(trx, userId, body, options));
  }

  /**
   * Every new ticket goes to a support person by its category, logged as
   * the Veo Agent's doing. Runs in the caller's transaction, so what the
   * caller saves with the ticket is there exactly when the ticket is.
   */
  async function createTicketIn(
    trx: Transaction<Database>,
    userId: string,
    body: CreateSupportTicketRequest,
    options: CreateTicketOptions = {},
  ): Promise<{
    id: string;
    number: number;
    assignment: { assigneeId: string; reason: string } | null;
    /** The files that are on it. */
    attachmentIds: string[];
  }> {
    const content = body.content.trim();
    const plainText = markdownToPlainText(content);
    const kind = body.kind;
    const fallbackTitle = kind === "problem" ? "Problem report" : "Feedback";
    const title = options.title ?? titleFrom(plainText, fallbackTitle);
    const courseId =
      body.courseId &&
      (await supportRepository.courseExists(trx, body.courseId))
        ? body.courseId
        : null;
    const attachmentIds = [...new Set(body.attachmentIds ?? [])];
    const id = crypto.randomUUID();

    const ticket = await supportRepository.insertTicket(trx, {
      id,
      userId,
      kind,
      category: body.category,
      rating: kind === "feedback" ? (body.rating ?? null) : null,
      status: kind === "problem" ? "open" : "new",
      title,
      content,
      plainText,
      pagePath: body.pagePath?.trim() || null,
      pageLabel: body.pageLabel?.trim() || null,
      courseId,
      technical: body.technical ? JSON.stringify(body.technical) : null,
      contactAllowed: body.contactAllowed ?? true,
      veoProposalId: options.veoProposalId ?? null,
    });
    const claimed = await supportRepository.claimAttachments(trx, {
      attachmentIds,
      ownerId: userId,
      ticketId: id,
      messageId: null,
    });
    if (
      claimed.length !== attachmentIds.length &&
      !options.withoutMissingFiles
    ) {
      throw httpError(
        400,
        "INVALID_ATTACHMENT",
        "One of the files is no longer available. Remove it and add it again.",
      );
    }
    const { routed, nobodyThere } = await routeTicket(trx, body.category);
    const now = new Date();
    // An outage many report is told of once, not once a report.
    const many =
      kind === "problem"
        ? await manyLikeIt(trx, {
            id,
            userId,
            category: body.category,
            title,
            content,
          })
        : null;
    const reports = many ? { reports: many.people } : {};
    if (routed || options.priority) {
      await staffRepository.updateTicketFields(trx, id, {
        ...(options.priority ? { priority: options.priority } : {}),
        ...(routed
          ? { assignee: { id: routed.id, by: VEO_AGENT_USER_ID, at: now } }
          : {}),
      });
    }
    if (options.priority) {
      await staffRepository.insertEvent(trx, {
        ticketId: id,
        actorId: VEO_AGENT_USER_ID,
        type: "priority_changed",
        data: { from: null, to: options.priority, auto: true },
      });
    }
    if (routed) {
      await staffRepository.insertEvent(trx, {
        ticketId: id,
        actorId: VEO_AGENT_USER_ID,
        type: "assigned",
        data: { assigneeId: routed.id, auto: true, reason: routed.reason },
      });
      // Taking your own ticket needs no message.
      if (routed.id !== userId) {
        await outbox.publish(trx, {
          type: "support.assigned",
          version: 1,
          dedupeKey: many
            ? `support.assigned:many:${routed.id}:${many.outage}`
            : `support.assigned:${id}:${routed.id}:auto`,
          occurredAt: now,
          payload: {
            recipientUserId: routed.id,
            ticketId: id,
            ticketNumber: Number(ticket.number),
            ticketKind: kind,
            ticketTitle: title.slice(0, 200),
            assignedByName: await veoAgentName(trx),
            ...reports,
          },
        });
      }
    }
    // The assignee already hears of it through `support.assigned`.
    const team = (
      await listPlatformPermissionHolders(trx, "support.manage", 200)
    ).filter((holder) => holder !== routed?.id);
    // Only an admin can set somebody else for the area. One who may not read
    // tickets hears that it has no owner, and none of its words.
    const outside = nobodyThere
      ? (
          await listPlatformPermissionHolders(
            trx,
            "platform.settings.update",
            200,
          )
        ).filter((holder) => !team.includes(holder))
      : [];
    for (const [recipientUserIds, isOutside] of [
      [team, false],
      [outside, true],
    ] as const) {
      if (recipientUserIds.length === 0) continue;
      await outbox.publish(trx, {
        type: "support.ticket_created",
        version: 1,
        dedupeKey: `support.ticket_created:${many ? `many:${many.outage}` : id}${isOutside ? ":outside" : ""}`,
        occurredAt: new Date(),
        payload: {
          recipientUserIds,
          ticketId: id,
          ticketNumber: Number(ticket.number),
          ticketKind: kind,
          ticketTitle: isOutside ? "" : title,
          ...reports,
          ...(nobodyThere ? { nobodyThere } : {}),
          ...(isOutside ? { outside: true } : {}),
        },
      });
    }
    if (options.tell && options.tell !== routed?.id) {
      await tellLearnerReplied(
        trx,
        { id, number: Number(ticket.number), kind },
        {
          id,
          from: userId,
          text: plainText,
          to: await readersOf([options.tell], userId),
        },
      );
    }
    return {
      id: ticket.id,
      number: Number(ticket.number),
      assignment: routed
        ? { assigneeId: routed.id, reason: routed.reason }
        : null,
      attachmentIds: claimed,
    };
  }

  /**
   * The sender takes back a ticket made a moment ago (the agent's Undo): it
   * must be theirs, still unanswered, and is closed as resolved, with its
   * Activity saying so. Nothing is deleted.
   */
  async function withdrawTicket(
    userId: string,
    ticketId: string,
  ): Promise<void> {
    await database.transaction().execute(async (trx) => {
      const ticket = await staffRepository.lockTicket(trx, ticketId);
      const owner = await trx
        .selectFrom("support_tickets")
        .select(["user_id"])
        .where("id", "=", ticketId)
        .executeTakeFirst();
      if (!ticket || owner?.user_id !== userId) {
        throw httpError(
          404,
          "SUPPORT_TICKET_NOT_FOUND",
          "We couldn't find this.",
        );
      }
      const answered = await trx
        .selectFrom("support_messages")
        .select("id")
        .where("ticket_id", "=", ticketId)
        .where("author_role", "=", "staff")
        .limit(1)
        .executeTakeFirst();
      if (answered) {
        throw httpError(
          409,
          "SUPPORT_TICKET_ANSWERED",
          "The team has already answered this, so it can't be taken back.",
        );
      }
      await dropCorrections(trx, ticketId);
      const finished = ticket.kind === "problem" ? "resolved" : "planned";
      if (ticket.status === finished) return;
      await staffRepository.updateTicketFields(trx, ticketId, {
        status: finished,
        resolvedAt: new Date(),
      });
      await staffRepository.insertEvent(trx, {
        ticketId,
        actorId: userId,
        type: "status_changed",
        data: { from: ticket.status, to: finished, withdrawn: true },
      });
    });
  }

  async function listMine(userId: string): Promise<SupportTicketListResponse> {
    const rows = await supportRepository.listUserTickets(database, userId);
    return {
      tickets: rows.map((row) => ({
        id: row.id,
        number: Number(row.number),
        kind: row.kind,
        category: row.category,
        rating: row.rating,
        status: row.status,
        title: row.title,
        pageLabel: row.page_label,
        createdAt: iso(row.created_at),
        lastMessageAt: iso(row.last_message_at),
        unread: row.unread,
        replyCount: Number(row.reply_count),
        attachmentCount: Number(row.attachment_count),
      })),
    };
  }

  async function unreadCount(userId: string) {
    return {
      unread: await supportRepository.countUserUnread(database, userId),
    };
  }

  async function getTicket(
    viewerId: string,
    ticketId: string,
    asStaff = false,
    opened = true,
  ): Promise<SupportTicketDetail> {
    const { ticket, isStaff } = await loadVisibleTicket(
      viewerId,
      ticketId,
      asStaff,
    );
    // Opening it is reading it. Cleared before the messages are read: a
    // reply that lands in between is then in this answer, or sets the flag
    // again, and is never marked read unseen.
    if (!opened || inProcessCaller()) {
      // Changed from the list, or read by an AI app (in process): nobody has
      // read it yet.
    } else if (isStaff && playerReportText(ticket.content)) {
      await markRepeatsRead(database, ticket);
    } else if (isStaff ? ticket.staff_unread : ticket.user_unread) {
      await supportRepository.markRead(
        database,
        ticketId,
        isStaff ? "staff" : "user",
      );
    }
    const [messages, attachments, staffSection, repeats, developerTask] =
      await Promise.all([
        supportRepository.listMessages(database, ticketId, isStaff),
        supportRepository.listTicketAttachments(database, ticketId),
        // The assignee, priority and Activity are the team's alone.
        isStaff ? staff.staffSection(ticket, viewerId) : null,
        isStaff && playerReportText(ticket.content)
          ? listRepeats(database, ticket)
          : [],
        isStaff
          ? developerTaskOf(database, viewerId, ticket.developer_task_id)
          : null,
      ]);

    const visibleMessageIds = new Set(
      messages.filter((message) => !message.deleted_at).map((m) => m.id),
    );
    const byMessage = new Map<string, SupportAttachment[]>();
    const onTicket: SupportAttachment[] = [];
    for (const attachment of attachments) {
      if (!attachment.message_id) {
        onTicket.push(presentAttachment(attachment));
      } else if (visibleMessageIds.has(attachment.message_id)) {
        const list = byMessage.get(attachment.message_id) ?? [];
        list.push(presentAttachment(attachment));
        byMessage.set(attachment.message_id, list);
      }
    }
    const staffReplies = messages.filter(
      (message) =>
        message.author_role === "staff" &&
        !message.internal &&
        !message.deleted_at,
    );

    return {
      id: ticket.id,
      number: Number(ticket.number),
      kind: ticket.kind,
      category: ticket.category,
      rating: ticket.rating,
      status: ticket.status,
      title: ticket.title,
      pageLabel: ticket.page_label,
      pagePath: ticket.page_path,
      courseId: ticket.course_id,
      technical: ticket.technical,
      contactAllowed: ticket.contact_allowed,
      content: ticket.content,
      createdAt: iso(ticket.created_at),
      lastMessageAt: iso(ticket.last_message_at),
      resolvedAt: ticket.resolved_at ? iso(ticket.resolved_at) : null,
      unread: !opened && (isStaff ? ticket.staff_unread : ticket.user_unread),
      replyCount: staffReplies.length,
      // What this viewer can open: a learner never counts internal notes' files.
      attachmentCount:
        onTicket.length +
        [...byMessage.values()].reduce((sum, list) => sum + list.length, 0),
      attachments: onTicket,
      requester: {
        id: ticket.requester_id,
        name: ticket.requester_name,
        username: ticket.requester_username,
        avatarUrl: displayAvatarUrl(ticket.requester_avatar),
        // A learner sees their own address; staff see it to reply.
        email: ticket.requester_email,
      },
      messages: messages.map((message) => ({
        id: message.id,
        authorRole: message.author_role,
        internal: message.internal,
        content: message.deleted_at ? "" : message.content,
        createdAt: iso(message.created_at),
        editedAt: message.updated_at ? iso(message.updated_at) : null,
        deletedAt: message.deleted_at ? iso(message.deleted_at) : null,
        pinned: message.internal && message.pinned,
        author: {
          id: message.author_id,
          name:
            message.author_name ??
            (message.author_role === "staff"
              ? "ProCodrr team"
              : "Deleted user"),
          username: message.author_username,
          avatarUrl: displayAvatarUrl(message.author_avatar),
        },
        attachments: byMessage.get(message.id) ?? [],
      })),
      viewerIsStaff: isStaff,
      staff: staffSection && { ...staffSection, repeats, developerTask },
    };
  }

  async function postMessage(
    viewerId: string,
    ticketId: string,
    body: CreateSupportMessageRequest,
    asStaff = false,
  ): Promise<SupportTicketDetail> {
    const { ticket, isStaff } = await loadVisibleTicket(
      viewerId,
      ticketId,
      asStaff,
    );
    if (isStaff && !(await canManage(viewerId))) {
      throw httpError(
        403,
        "FORBIDDEN",
        "You can read reports but not answer them.",
      );
    }
    const internal = isStaff && Boolean(body.internal);
    if (!isStaff && (body.internal || body.status)) {
      throw httpError(403, "FORBIDDEN", "Only the support team can do this.");
    }
    if (body.status && !supportStatusFitsKind(ticket.kind, body.status)) {
      throw httpError(
        400,
        "INVALID_STATUS",
        "This status does not apply here.",
      );
    }
    const content = body.content.trim();
    const plainText = markdownToPlainText(content);
    const attachmentIds = [...new Set(body.attachmentIds ?? [])];
    const repeatIds = body.status
      ? [...new Set(body.repeatIds ?? [])].filter((id) => id !== ticketId)
      : [];
    const messageId = crypto.randomUUID();
    const now = new Date();
    let finished = false;

    await database.transaction().execute(async (trx) => {
      // The status as it stands now, held until this reply is saved, so a
      // change made meanwhile by the team is not missed.
      // Always locked in the same order, so two changes cannot block each
      // other.
      let currentStatus: SupportTicketStatus | undefined;
      for (const id of [ticketId, ...repeatIds].sort()) {
        const status = await supportRepository.lockTicketStatus(trx, id);
        if (id === ticketId) currentStatus = status;
      }
      // Before the message is in: it makes this one a row of its own.
      if (
        repeatIds.length > 0 &&
        !(await areRepeats(trx, [ticketId, ...repeatIds]))
      ) {
        throw httpError(
          409,
          "SUPPORT_REPEATS_CHANGED",
          "These reports have just changed. Look at the list again.",
        );
      }
      // Repeats have the same status: what is true of one is true of each.
      if (body.status && body.seen && body.seen.status !== currentStatus) {
        throw httpError(
          409,
          "SUPPORT_TICKET_CHANGED",
          "Someone else has just changed the status. Look at it and send again.",
        );
      }
      // A learner answering a report that was waiting on them, or that was
      // closed, opens it again.
      const nextStatus: SupportTicketStatus | undefined = isStaff
        ? body.status
        : ticket.kind === "problem" &&
            (currentStatus === "waiting" || currentStatus === "resolved")
          ? "open"
          : undefined;
      finished =
        nextStatus !== undefined &&
        nextStatus !== currentStatus &&
        isFinishedStatus(ticket.kind, nextStatus);
      await supportRepository.insertMessage(trx, {
        id: messageId,
        ticketId,
        authorId: viewerId,
        authorRole: isStaff ? "staff" : "user",
        internal,
        content,
        plainText,
      });
      const claimed = await supportRepository.claimAttachments(trx, {
        attachmentIds,
        ownerId: viewerId,
        ticketId,
        messageId,
      });
      // A learner's words are kept even when a file is gone; the answer
      // shows which files are there. The team is told to add it again.
      if (isStaff && claimed.length !== attachmentIds.length) {
        throw httpError(
          400,
          "INVALID_ATTACHMENT",
          "One of the files is no longer available. Remove it and add it again.",
        );
      }
      await supportRepository.updateTicket(trx, ticketId, {
        ...(nextStatus
          ? {
              status: nextStatus,
              resolvedAt: nextStatus === "resolved" ? now : null,
            }
          : {}),
        ...(internal
          ? {}
          : isStaff
            ? { userUnread: true, lastMessageAt: now }
            : { staffUnread: true, lastMessageAt: now }),
      });
      if (nextStatus && nextStatus !== currentStatus) {
        // The sender is one person with one problem: told once, below.
        for (const id of repeatIds) {
          await supportRepository.updateTicket(trx, id, {
            status: nextStatus,
            resolvedAt: nextStatus === "resolved" ? now : null,
          });
        }
        for (const id of [ticketId, ...repeatIds]) {
          await insertEvent(trx, {
            ticketId: id,
            actorId: viewerId,
            type: "status_changed",
            data: { from: currentStatus, to: nextStatus },
          });
        }
      }
      if (isStaff && !internal) {
        await outbox.publish(trx, {
          type: "support.reply_posted",
          version: 1,
          dedupeKey: `support.reply_posted:${messageId}`,
          occurredAt: now,
          payload: {
            recipientUserId: ticket.user_id,
            ticketId,
            ticketNumber: Number(ticket.number),
            ticketKind: ticket.kind,
            replySnippet: snippetFrom(plainText, 280) || "New reply",
            // Feedback sent with "don't contact me" gets the reply in the
            // app only, never by email.
            emailAllowed: ticket.kind === "problem" || ticket.contact_allowed,
          },
        });
      }
    });
    if (finished && ticket.user_id !== viewerId) {
      await onTicketFinished?.({
        id: ticketId,
        number: Number(ticket.number),
        kind: ticket.kind,
        category: ticket.category,
        title: ticket.title,
        userId: ticket.user_id,
        contactAllowed: ticket.contact_allowed,
        finishedAt: now,
      });
    }

    return await getTicket(viewerId, ticketId, asStaff);
  }

  /** Tells the team that a learner answered, each of them once. */
  async function tellLearnerReplied(
    trx: Transaction<Database>,
    ticket: { id: string; number: number; kind: SupportTicketKind },
    reply: { id: string; from: string; text: string; to: readonly string[] },
  ) {
    if (reply.to.length === 0) return;
    const learner = await trx
      .selectFrom("users")
      .select("display_name")
      .where("id", "=", reply.from)
      .executeTakeFirst();
    await outbox.publish(trx, {
      type: "support.learner_replied",
      version: 1,
      dedupeKey: `support.learner_replied:${reply.id}`,
      occurredAt: new Date(),
      payload: {
        recipientUserIds: [...reply.to],
        ticketId: ticket.id,
        ticketNumber: ticket.number,
        ticketKind: ticket.kind,
        learnerName: learner?.display_name?.trim() || "A learner",
        replySnippet: snippetFrom(reply.text, 280) || "New reply",
      },
    });
  }

  /** Those of `ids` who may read support tickets, without `except`. */
  async function readersOf(
    ids: ReadonlyArray<string | null | undefined>,
    except: string,
  ) {
    const readers: string[] = [];
    for (const id of new Set(ids)) {
      if (id && id !== except && (await canRead(id))) readers.push(id);
    }
    return readers;
  }

  /**
   * The sender's words added to their own ticket, in the caller's
   * transaction (the agent's cards). A resolved or waiting report opens
   * again; `reopens` is what they were shown, and it must still be so. Who
   * has the ticket hears of it, with `tell`; else everyone who may answer.
   */
  async function addLearnerMessageIn(
    trx: Transaction<Database>,
    userId: string,
    ticketId: string,
    message: {
      content: string;
      attachmentIds: readonly string[];
      reopens: boolean;
      tell?: string | undefined;
    },
  ): Promise<{ attachmentIds: string[] }> {
    const status = await supportRepository.lockTicketStatus(trx, ticketId);
    const ticket = await supportRepository.findTicket(trx, ticketId);
    if (!ticket || ticket.user_id !== userId) {
      throw httpError(
        404,
        "SUPPORT_TICKET_NOT_FOUND",
        "We couldn't find this.",
      );
    }
    const isProblem = ticket.kind === "problem";
    if (message.reopens !== (isProblem && status === "resolved")) {
      throw httpError(
        409,
        "SUPPORT_TICKET_CHANGED",
        "This ticket has just changed. Look at it again.",
      );
    }
    const id = crypto.randomUUID();
    const now = new Date();
    const plainText = markdownToPlainText(message.content);
    await supportRepository.insertMessage(trx, {
      id,
      ticketId,
      authorId: userId,
      authorRole: "user",
      internal: false,
      content: message.content,
      plainText,
    });
    const attachmentIds = await supportRepository.claimAttachments(trx, {
      attachmentIds: [...message.attachmentIds],
      ownerId: userId,
      ticketId,
      messageId: id,
    });
    const opens = isProblem && (status === "resolved" || status === "waiting");
    await supportRepository.updateTicket(trx, ticketId, {
      ...(opens ? { status: "open", resolvedAt: null } : {}),
      staffUnread: true,
      lastMessageAt: now,
    });
    if (message.reopens) {
      await staffRepository.insertEvent(trx, {
        ticketId,
        actorId: userId,
        type: "status_changed",
        data: { from: "resolved", to: "open" },
      });
    }
    const told = await readersOf([ticket.assignee_id, message.tell], userId);
    const to =
      told.length > 0
        ? told
        : (
            await listPlatformPermissionHolders(trx, "support.manage", 200)
          ).filter((holder) => holder !== userId);
    await tellLearnerReplied(
      trx,
      { id: ticketId, number: Number(ticket.number), kind: ticket.kind },
      { id, from: userId, text: plainText, to },
    );
    return { attachmentIds };
  }

  /**
   * What a reply to a ticket can be written from, for a team member who may
   * answer it: what was said in public (never a team note), and how reports
   * like it were solved, with the names in each to take out.
   */
  async function replyContext(staffId: string, ticketId: string) {
    if (!(await canManage(staffId))) throw ticketNotFound();
    const ticket = await supportRepository.findTicket(database, ticketId);
    if (!ticket) throw ticketNotFound();
    const [messages, similar] = await Promise.all([
      supportRepository.listMessages(database, ticketId, false),
      ticket.kind === "problem"
        ? supportRepository.findSolvedLike(database, ticketId, ticket.title)
        : [],
    ]);
    const said = messages.filter((message) => !message.deleted_at);
    return {
      title: ticket.title,
      content: ticket.content,
      names: [
        ticket.requester_name,
        ...said.map((message) => message.author_name),
      ].filter((name) => name !== null),
      messages: said.map((message) => ({
        from:
          message.author_role === "staff"
            ? ("team" as const)
            : ("learner" as const),
        text: markdownToPlainText(message.content),
      })),
      similar: similar.map((one) => ({
        title: one.title,
        reply: markdownToPlainText(one.reply),
        names: [one.requester_name, one.author_name].filter(
          (name) => name !== null,
        ),
      })),
    };
  }

  /** The learner's open tickets, for a team member who may answer them. */
  async function openTicketsOf(staffId: string, learnerId: string) {
    if (!(await canManage(staffId))) return [];
    const { tickets } = await listMine(learnerId);
    return tickets
      .filter(({ status }) => status !== "resolved" && status !== "planned")
      .slice(0, 10)
      .map(({ id, number, title }) => ({ id, number, title }));
  }

  /**
   * Status, assignee, priority or category, changed by staff and logged.
   * From the list too, so it does not count as reading the ticket.
   */
  async function updateTicket(
    staffId: string,
    ticketId: string,
    body: UpdateSupportTicketRequest,
  ): Promise<UpdateSupportTicketResponse> {
    const finished = await staff.updateTicket(staffId, ticketId, body);
    const senderTold =
      finished && finished.userId !== staffId
        ? ((await onTicketFinished?.(finished)) ?? false)
        : false;
    return {
      ...(await getTicket(staffId, ticketId, true, false)),
      senderTold,
    };
  }

  async function editMessage(
    staffId: string,
    ticketId: string,
    messageId: string,
    content: string,
  ): Promise<SupportTicketDetail> {
    await staff.editMessage(staffId, ticketId, messageId, content);
    return await getTicket(staffId, ticketId, true);
  }

  async function pinNote(
    staffId: string,
    ticketId: string,
    messageId: string,
    pinned: boolean,
  ): Promise<SupportTicketDetail> {
    await staff.pinNote(staffId, ticketId, messageId, pinned);
    return await getTicket(staffId, ticketId, true);
  }

  async function deleteMessage(
    staffId: string,
    ticketId: string,
    messageId: string,
  ): Promise<SupportTicketDetail> {
    await staff.deleteMessage(staffId, ticketId, messageId);
    return await getTicket(staffId, ticketId, true);
  }

  async function listForStaff(
    viewerId: string,
    query: SupportAdminListQuery,
  ): Promise<SupportAdminListResponse> {
    const limit = query.limit ?? 30;
    const sort = query.sort ?? "newest";
    const assignee = choice(
      query.assignees,
      query.assigneeMode,
      query.assignee,
    );
    const filters = {
      kind: query.kind,
      status: choice(query.statuses, query.statusMode, query.status),
      category: choice(query.categories, query.categoryMode, query.category),
      rating: choice(query.ratings, query.ratingMode, query.rating),
      active: query.active,
      assignee: assignee && {
        ...assignee,
        values: assignee.values.map((value) =>
          value === "none" ? null : value === "me" ? viewerId : value,
        ),
      },
      search: query.search,
    };
    const [rows, totalCount] = await Promise.all([
      supportRepository.listAdminTickets(database, filters, {
        sort,
        limit,
        cursor: decodeCursor(query.cursor),
      }),
      supportRepository.countAdminTickets(database, filters),
    ]);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      tickets: page.map((row) => ({
        id: row.id,
        number: Number(row.number),
        kind: row.kind,
        category: row.category,
        rating: row.rating,
        status: row.status,
        title: row.title,
        snippet: snippetFrom(
          playerReportText(row.content) ?? row.plain_text,
          ROW_TEXT_LENGTH,
        ),
        pageLabel: row.page_label,
        contactAllowed: row.contact_allowed,
        createdAt: iso(row.created_at),
        lastMessageAt: iso(row.last_message_at),
        unread: row.unread,
        replyCount: Number(row.reply_count),
        attachmentCount: Number(row.attachment_count),
        requester: {
          id: row.requester_id,
          name: row.requester_name,
          username: row.requester_username,
          avatarUrl: displayAvatarUrl(row.requester_avatar),
          email: row.requester_email,
        },
        assignee: row.assignee_id
          ? {
              id: row.assignee_id,
              name: row.assignee_name ?? "Former team member",
              username: row.assignee_username,
              avatarUrl: displayAvatarUrl(row.assignee_avatar),
            }
          : null,
        priority: row.priority,
        repeats: row.members.length > 1 ? row.members : [],
      })),
      nextCursor: rows.length > limit && last ? encodeCursor(last) : null,
      totalCount,
      moreRows: Number(rows[0]?.rows_left ?? 0) - page.length,
    };
  }

  async function statsForStaff(
    viewerId: string,
  ): Promise<SupportAdminStatsResponse> {
    const [byStatus, breakdown, mine] = await Promise.all([
      supportRepository.countByStatus(database),
      supportRepository.feedbackBreakdown(database),
      staff.assignedToMe(viewerId),
    ]);
    const count = (kind: string, status: string) =>
      Number(
        byStatus.find((row) => row.kind === kind && row.status === status)
          ?.count ?? 0,
      );
    const unreadProblems = byStatus
      .filter((row) => row.kind === "problem")
      .reduce((sum, row) => sum + Number(row.unread), 0);
    const ratings = [1, 2, 3, 4, 5].map((rating) =>
      Number(
        breakdown.ratings.find((row) => row.rating === rating)?.count ?? 0,
      ),
    );
    const category = (name: string) =>
      Number(
        breakdown.categories.find((row) => row.category === name)?.count ?? 0,
      );
    const average = breakdown.totals?.average;
    return {
      problems: {
        open: count("problem", "open"),
        in_progress: count("problem", "in_progress"),
        waiting: count("problem", "waiting"),
        resolved: count("problem", "resolved"),
        unread: unreadProblems,
        assignedToMe: mine.problems,
      },
      feedback: {
        new: count("feedback", "new"),
        reviewed: count("feedback", "reviewed"),
        planned: count("feedback", "planned"),
        total: Number(breakdown.totals?.total ?? 0),
        averageRating:
          average === null || average === undefined
            ? null
            : Math.round(Number(average) * 10) / 10,
        ratings,
        idea: category("idea"),
        like: category("like"),
        confusing: category("confusing"),
        content: category("content"),
        contactable: Number(breakdown.totals?.contactable ?? 0),
        assignedToMe: mine.feedback,
      },
    };
  }

  /** Removes this account's uploads it never sent, a day after they were made. */
  async function tidyAbandonedUploads(userId: string) {
    const abandoned = await supportRepository.listAbandonedAttachments(
      database,
      userId,
      new Date(Date.now() - DAY_MS),
    );
    if (abandoned.length === 0) return;
    // Only those still unsent when deleted: one sent meanwhile is kept.
    const removed = await supportRepository.deleteUnclaimedAttachments(
      database,
      abandoned.map((row) => row.id),
    );
    await Promise.all(
      removed.map((row) => uploadStore.remove(fileNameOf(row.storage_key))),
    );
  }

  async function assertDailyAllowance(db: DatabaseExecutor, userId: string) {
    const usedBytes = await supportRepository.uploadedBytesSince(
      db,
      userId,
      new Date(Date.now() - DAY_MS),
    );
    if (usedBytes >= DAILY_UPLOAD_BYTES) {
      throw httpError(
        429,
        "UPLOAD_QUOTA_EXCEEDED",
        "You've added a lot of files today. Try again tomorrow.",
      );
    }
  }

  /** Deletes uploads of theirs that were not sent with anything. */
  async function discardUploads(userId: string, ids: readonly string[]) {
    const removed = await supportRepository.deleteUnclaimedAttachments(
      database,
      ids,
      userId,
    );
    await Promise.all(
      removed.map((row) => uploadStore.remove(fileNameOf(row.storage_key))),
    );
  }

  /**
   * `roles`: the uploader's account roles: a learner whose uploads an admin
   * blocked is refused. The files take none of the learner's space.
   */
  async function uploadAttachment(
    userId: string,
    file: IncomingSupportFile,
    roles: readonly string[],
  ): Promise<SupportAttachment> {
    const mimeType = supportTypeOf(file.filename, file.mimetype);
    if (!isSupportType(mimeType)) {
      throw httpError(
        415,
        "UNSUPPORTED_MEDIA_TYPE",
        "Choose an image, a video, an audio recording, a document, a ZIP or a code file.",
      );
    }
    await assertDailyAllowance(database, userId);
    // Takes none of their space; answered before the file comes in.
    await storageGuard.assertNotBlocked(database, { userId, roles });

    const id = crypto.randomUUID();
    const fileName = `${id}${resolveExtension(file.filename, mimeType)}`;
    const stored = await uploadStore.putNamedFromStream({
      fileName,
      mimeType,
      stream: file.stream,
    });
    if (stored.size > SUPPORT_ATTACHMENT_MAX_BYTES || file.isTruncated()) {
      await uploadStore.remove(fileName);
      throw httpError(413, "PAYLOAD_TOO_LARGE", "Files can be up to 50 MB.");
    }
    if (stored.size === 0) {
      await uploadStore.remove(fileName);
      throw httpError(400, "EMPTY_FILE", "This file is empty.");
    }
    const row = {
      id,
      ownerId: userId,
      storageKey: `${OBJECT_PREFIX}/${fileName}`,
      fileName: file.filename.slice(0, 255) || fileName,
      mimeType,
      fileSize: stored.size,
      ...file.dimensions(),
    };
    try {
      await database.transaction().execute(async (trx) => {
        // One at a time, so files sent at once cannot all pass the limit.
        await supportRepository.lockUploads(trx, userId);
        await assertDailyAllowance(trx, userId);
        await supportRepository.insertAttachment(trx, row);
      });
    } catch (error) {
      await uploadStore.remove(fileName);
      throw error;
    }
    void tidyAbandonedUploads(userId).catch(() => undefined);
    return presentAttachment({
      id,
      file_name: row.fileName,
      mime_type: row.mimeType,
      file_size: row.fileSize,
      width: row.width,
      height: row.height,
    });
  }

  /**
   * A file for its uploader, the ticket's sender, or support staff. Files on
   * internal notes are for staff only. Anything else answers "not found".
   */
  async function openAttachment(viewerId: string, attachmentId: string) {
    const attachment = await supportRepository.findAttachment(
      database,
      attachmentId,
    );
    const notFound = () =>
      httpError(404, "SUPPORT_ATTACHMENT_NOT_FOUND", "File not found.");
    if (!attachment) throw notFound();
    // An internal note's file is for staff only, its uploader included.
    const hidden =
      attachment.message_internal || Boolean(attachment.message_deleted_at);
    const isUploader = attachment.owner_id === viewerId && !hidden;
    const isTicketOwner = attachment.ticket_user_id === viewerId && !hidden;
    if (!isUploader && !isTicketOwner && !(await canRead(viewerId))) {
      throw notFound();
    }
    const file = await uploadStore.get(fileNameOf(attachment.storage_key));
    if (!file) throw notFound();
    return {
      ...file,
      mimeType: attachment.mime_type,
      fileName: attachment.file_name,
    };
  }

  /**
   * The owner deletes their own files to free storage space: gone from the
   * ticket, and from storage. Returns the ids deleted (only the owner's).
   */
  async function removeOwnAttachments(
    userId: string,
    attachmentIds: readonly string[],
  ): Promise<string[]> {
    const removed = await supportRepository.deleteOwnAttachments(
      database,
      userId,
      attachmentIds,
    );
    await Promise.all(
      removed.map((row) =>
        uploadStore.remove(fileNameOf(row.storage_key)).catch(() => undefined),
      ),
    );
    return removed.map((row) => row.id);
  }

  /** An unfinished ticket of this person that looks like this text. */
  async function similarOpenTicket(userId: string, content: string) {
    const title = titleFrom(
      markdownToPlainText(content.trim()),
      "Problem report",
    );
    const found = await supportRepository.findSimilarOpenTicket(
      database,
      userId,
      title,
    );
    return found
      ? { id: found.id, number: Number(found.number), title: found.title }
      : null;
  }

  return {
    createTicket,
    createTicketIn,
    withdrawTicket,
    similarOpenTicket,
    listMine,
    unreadCount,
    getTicket,
    postMessage,
    addLearnerMessageIn,
    canManage,
    replyContext,
    openTicketsOf,
    updateTicket,
    editMessage,
    pinNote,
    deleteMessage,
    listTeam: staff.listTeam,
    listRoutes: staff.listRoutes,
    /** Who takes the work of an area now, its backup too, for a task. */
    areaPeople: async (
      category: SupportTicketCategory,
      executor?: DatabaseExecutor | null,
    ) => (await areaPeople(executor ?? database, category)).there,
    setAway: staff.setAway,
    setRoute: staff.setRoute,
    listForStaff,
    statsForStaff,
    discardUploads,
    uploadAttachment,
    openAttachment,
    removeOwnAttachments,
  };
}

export type SupportService = ReturnType<typeof createSupportService>;
