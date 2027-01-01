import {
  CHAT_BODY_MAX_BYTES,
  CHAT_CHANGES_MAX,
  CHAT_DELETE_FOR_EVERYONE_HOURS,
  CHAT_EDIT_WINDOW_MINUTES,
  CHAT_MAX_PINNED_MESSAGES,
  CHAT_PAGE_SIZE,
  CHAT_RESTORE_DAYS,
  type ChatForwardRequest,
  type ChatMessage,
  type ChatSendMessageRequest,
  type ChatTypingActivity,
} from "@veolms/contracts";
import { cacheTags, createCache } from "@veolms/api-core";

import {
  type DatabaseExecutor,
  isAssistantUserId,
  isSystemNoticesUserId,
  type ChatAttachmentRef,
} from "@veolms/database";

import { AppError } from "../../../lib/errors.ts";
import { createOutboxService } from "../../../events/outbox.service.ts";
import { config } from "../../../config.ts";
import {
  CHAT_MESSAGE_SENT_EVENT,
  isPushConfigured,
} from "../../notifications/index.ts";
import { listUserRoleNames } from "../../auth/authentication/authentication.repository.ts";
import { createStorageGuard } from "../../storage/index.ts";
import type { ChatMessageSentEvent } from "../push/chat-push.service.ts";
import { encodeChatEvent } from "../realtime/chat-bus.ts";
import { ROLE_LEVEL } from "../shared/chat.access.ts";
import { ChatErrors } from "../shared/chat.errors.ts";
import {
  presentMessage,
  presentPerson,
  preview,
} from "../shared/chat.presenters.ts";
import { createRoomViews, type RoomAccess } from "../shared/chat.room-views.ts";
import type { ChatMessageSent, ChatRuntime } from "../shared/chat.runtime.ts";

const HOUR_MS = 60 * 60 * 1000;
/** One emoji (with skin tones / joiners), like WhatsApp reactions. */
const EMOJI =
  /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:[\p{Emoji_Modifier}‍️\p{Extended_Pictographic}\p{Regional_Indicator}])*$/u;

/** People listed in Message info (big groups show the first ones). */
const MESSAGE_INFO_LIMIT = 200;
const SEARCH_PAGE = 30;
/** Starred messages one person may keep (the list shows the newest 200). */
const MAX_STARS = 2_000;
const STARS_LISTED = 200;

/**
 * Pages of a chat's messages as everyone sees them, keyed by the chat's
 * change number: any new, edited, deleted, pinned or reacted message moves
 * it, so a cached page is never out of date and needs no clearing, on this
 * server or another. When 400 people open the same course group, the
 * database is read once per change, not once per person. Each viewer's
 * "deleted for me" messages are taken out afterwards (a tiny lookup).
 * Each page is labelled with its senders, so a change to one of them (a
 * team title) clears the pages they appear in, on every server.
 */
const pageCache = createCache<{
  messages: ChatMessage[];
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
  oldestSeq: number | null;
}>({
  name: "chat.message-pages",
  ttlMs: 10 * 60_000,
  maxBytes: 48 * 1024 * 1024,
});

function pageSenderTags(page: { messages: ChatMessage[] }): string[] {
  const ids = new Set<string>();
  for (const message of page.messages) {
    if (message.sender) ids.add(message.sender.id);
  }
  return [...ids].map((id) => cacheTags.user(id));
}

export function createMessagesService(runtime: ChatRuntime) {
  const { database, repository, access, receipts, updates } = runtime;
  const views = createRoomViews(runtime);
  const outbox = createOutboxService();
  const space = createStorageGuard();

  async function publishMessage(
    type: "message" | "update",
    message: ChatMessage,
  ) {
    try {
      await repository.publish(
        database,
        encodeChatEvent({
          type,
          roomId: message.roomId,
          seq: message.seq,
          eventSeq: message.eventSeq,
          json: JSON.stringify(message),
        }),
      );
    } catch {
      // Best effort: clients catch up by number (CHAT_ROOM_PLAN.md §5.4).
    }
  }

  /** What other modules keep with a private chat's message as it changes. */
  const changing =
    (kind: string, message: ChatMessageSent) =>
    async (trx: DatabaseExecutor) => {
      if (kind !== "direct") return;
      for (const change of runtime.directMessageChanging) {
        await change(trx, message);
      }
    };

  async function loadMessage(roomId: string, seq: number) {
    const row = await repository.findMessage(database, roomId, seq);
    if (!row) throw ChatErrors.messageNotFound();
    return row;
  }

  /**
   * "Reply privately" (WhatsApp), for every member of the group (learners,
   * staff and admins; the owner's choice, 19 Nov): a private chat's reply
   * quoting a message the person it is with (or you) sent in a group. You
   * must be able to read the group, and the quoted message must still be
   * there.
   */
  async function checkPrivateQuote(
    userId: string,
    roomId: string,
    roomKind: string,
    fromRoomId: string,
    fromSeq: number,
  ): Promise<{ fromRoomId: string; fromSeq: number }> {
    if (roomKind !== "direct" || fromRoomId === roomId) {
      throw ChatErrors.messageNotFound();
    }
    await views.assertCanRead(database, userId, fromRoomId);
    const quoted = await repository.findMessage(database, fromRoomId, fromSeq);
    if (!quoted || quoted.deleted_at || !quoted.sender_id) {
      throw ChatErrors.messageNotFound();
    }
    if (
      quoted.sender_id !== userId &&
      !(await repository.findMember(database, roomId, quoted.sender_id))
    ) {
      throw ChatErrors.messageNotFound();
    }
    return { fromRoomId, fromSeq };
  }

  async function reloadAndPublish(roomId: string, seq: number) {
    const message = presentMessage(await loadMessage(roomId, seq));
    await publishMessage("update", message);
    return message;
  }

  /** Throws unless the person may post here now. */
  async function assertCanPost(userId: string, ctx: RoomAccess) {
    const { room } = ctx;
    if (room.status !== "active") {
      throw room.status === "locked"
        ? ChatErrors.locked()
        : ChatErrors.roomNotFound();
    }
    if (!ctx.canModerate) {
      const restriction = views.activeRestriction(ctx.restrictions, room.id, [
        "ban",
        "mute",
      ]);
      if (restriction) {
        throw restriction.type === "ban"
          ? ChatErrors.banned()
          : ChatErrors.muted(restriction.until);
      }
    }
    if (room.kind === "course") {
      if (
        !ctx.canModerate &&
        room.course_id &&
        !(await access.canParticipateInCourse(database, userId, room.course_id))
      ) {
        throw ChatErrors.joinCourseFirst();
      }
      if (room.posting_policy === "staff_only" && !ctx.canModerate) {
        throw ChatErrors.staffOnly();
      }
    }
    if (room.kind === "direct") {
      const peers = (await repository.listMembersOf(database, room.id)).filter(
        (m) => m.user_id !== userId,
      );
      const peer = peers[0];
      if (!peer) throw ChatErrors.noAccess();
      // Nobody writes to a closed account, the academy's notices included.
      if (await repository.isAccountClosed(database, peer.user_id)) {
        throw ChatErrors.directNotAllowed();
      }
      // A chat assistant answers anyone in its own chats; people may write
      // to it only while they are allowed to use it (role, feature on).
      if (isAssistantUserId(userId)) return { peerId: peer.user_id };
      // The notices chat: the academy writes, nobody replies.
      if (isSystemNoticesUserId(userId)) return { peerId: peer.user_id };
      if (isSystemNoticesUserId(peer.user_id)) throw ChatErrors.noticesOnly();
      if (isAssistantUserId(peer.user_id)) {
        if (!(await access.canUseAssistant(database, userId, peer.user_id))) {
          throw ChatErrors.assistantNotAllowed();
        }
        return { peerId: peer.user_id };
      }
      if (
        (await access.isChatStaff(database, peer.user_id)) &&
        !(await access.isTeamMemberNow(database, userId)) &&
        (await repository.countSenderMessages(
          database,
          room.id,
          peer.user_id,
        )) === 0
      ) {
        throw ChatErrors.staffFirst();
      }
      if (
        (await repository.blocksBetween(database, userId, peer.user_id))
          .length > 0
      ) {
        throw ChatErrors.blocked();
      }
      if (room.direct_status === "declined") throw ChatErrors.requestDeclined();
      const settings = await repository.getSettings(database);
      if (
        !(await access.directWritable(
          database,
          settings.direct_policy,
          userId,
          peer.user_id,
        ))
      ) {
        throw ChatErrors.directNotAllowed();
      }
      return { peerId: peer.user_id };
    }
    return { peerId: null };
  }

  /**
   * In-app notifications for @mentions, through the outbox (the
   * notification worker delivers them). Only people in the group who have
   * not turned its notifications off; never for normal group messages.
   */
  async function notifyMentions(
    roomId: string,
    senderName: string,
    message: { id: string; seq: number; body: string },
    mentions: readonly string[],
    roomTitle: string,
  ) {
    if (mentions.length === 0) return;
    const members = await repository.listNotifiableMembers(
      database,
      roomId,
      mentions,
    );
    // Only people the chat would still let in (not refunded, banned…).
    const readers = await views.filterCanRead(database, roomId, members);
    const recipients = members.filter((userId) => readers.has(userId));
    if (recipients.length === 0) return;
    await database.transaction().execute(async (trx) => {
      for (const recipientUserId of recipients) {
        await outbox.publish(trx, {
          type: "chat.mentioned",
          version: 1,
          dedupeKey: `chat.mentioned:${message.id}:${recipientUserId}`,
          occurredAt: new Date(),
          payload: {
            recipientUserId,
            actorName: senderName.slice(0, 255),
            roomTitle: roomTitle.slice(0, 255),
            snippet: preview(message.body).slice(0, 500) || "…",
            deepLink: `/chat/${roomId}?seq=${message.seq}`,
          },
        });
      }
    });
  }

  /**
   * Queues the phone pushes for a new message, through the outbox: the
   * notification worker asks the chat module (chat-push.service.ts) who
   * gets one, then sends them. Nothing is queued while this server
   * sends no pushes (push off or no app set up).
   */
  async function queueMessagePush(event: ChatMessageSentEvent) {
    if (!isPushConfigured(config)) return;
    await database.transaction().execute(async (trx) => {
      await outbox.publish(trx, {
        type: CHAT_MESSAGE_SENT_EVENT,
        version: 1,
        dedupeKey: `${CHAT_MESSAGE_SENT_EVENT}:${event.messageId}`,
        occurredAt: new Date(),
        payload: event,
      });
    });
  }

  /** A reaction's push to the message's author (same pipeline as messages). */
  async function queueReactionPush(event: ChatMessageSentEvent) {
    if (!isPushConfigured(config)) return;
    await database.transaction().execute(async (trx) => {
      await outbox.publish(trx, {
        type: CHAT_MESSAGE_SENT_EVENT,
        version: 1,
        // One push per person, message and emoji: toggling does not spam.
        dedupeKey: `${CHAT_MESSAGE_SENT_EVENT}:reaction:${event.messageId}:${event.senderId}:${event.reaction?.emoji ?? ""}`,
        occurredAt: new Date(),
        payload: event,
      });
    });
  }

  /** One page of a chat as everyone sees it (cached above). */
  async function readPage(
    roomId: string,
    query: { before?: number; after?: number; around?: number },
    limit: number,
  ) {
    let rows;
    let hasMoreBefore = false;
    let hasMoreAfter = false;
    if (query.around !== undefined) {
      const half = Math.max(1, Math.floor(limit / 2));
      const before = await repository.listMessages(database, null, roomId, {
        mode: "before",
        seq: query.around + 1,
        limit: half,
      });
      const after = await repository.listMessages(database, null, roomId, {
        mode: "after",
        seq: query.around,
        limit: limit - half,
      });
      rows = [...before.rows, ...after.rows];
      hasMoreBefore = before.hasMore;
      hasMoreAfter = after.hasMore;
    } else if (query.after !== undefined) {
      const page = await repository.listMessages(database, null, roomId, {
        mode: "after",
        seq: query.after,
        limit,
      });
      rows = page.rows;
      hasMoreAfter = page.hasMore;
    } else if (query.before !== undefined) {
      const page = await repository.listMessages(database, null, roomId, {
        mode: "before",
        seq: query.before,
        limit,
      });
      rows = page.rows;
      hasMoreBefore = page.hasMore;
    } else {
      const page = await repository.listMessages(database, null, roomId, {
        mode: "latest",
        limit,
      });
      rows = page.rows;
      hasMoreBefore = page.hasMore;
    }
    return {
      messages: rows.map(presentMessage),
      hasMoreBefore,
      hasMoreAfter,
      oldestSeq: await repository.oldestSeq(database, roomId),
    };
  }

  return {
    /** Throws unless the person may post in this chat now (uploads ask first). */
    async assertCanPostIn(userId: string, roomId: string) {
      const ctx = await views.assertCanRead(database, userId, roomId);
      await assertCanPost(userId, ctx);
      return ctx;
    },

    /**
     * "Message info" for your own message (WhatsApp): who has read it and
     * who has only received it. In a private chat with read receipts off on
     * either side, "read" is not told apart from "received".
     */
    async info(userId: string, roomId: string, seq: number) {
      const ctx = await views.assertCanRead(database, userId, roomId);
      const row = await loadMessage(roomId, seq);
      if (row.sender_id !== userId) throw ChatErrors.notYourMessage();
      const { reached, waiting } = await repository.messageReceipts(
        database,
        roomId,
        seq,
        userId,
        MESSAGE_INFO_LIMIT,
      );
      let receiptsHidden = false;
      if (ctx.room.kind === "direct") {
        // This chat's choice for each of you, else your settings.
        receiptsHidden =
          (
            await access.receiptsOffIn(
              database,
              [userId, ...reached.map((r) => r.id)].map((id) => ({
                roomId,
                userId: id,
              })),
            )
          ).size > 0;
      }
      // Admins, moderators and instructors read along quietly: they are
      // listed only when they answered the message (a reply or a reaction).
      const [repliers, reactors] = await Promise.all([
        repository.listRepliers(database, roomId, seq),
        repository.listReactions(
          database,
          roomId,
          seq,
          MESSAGE_INFO_LIMIT,
          userId,
        ),
      ]);
      const answered = new Set([...repliers, ...reactors.map((r) => r.id)]);
      const shown = [];
      for (const person of reached) {
        if (
          answered.has(person.id) ||
          !(await access.isChatStaff(database, person.id))
        ) {
          shown.push(person);
        }
      }
      const readBy = receiptsHidden
        ? []
        : shown.filter((r) => Number(r.last_read_seq) >= seq);
      const read = new Set(readBy.map((r) => r.id));
      const withTime = (row: (typeof reached)[number], at: Date | null) => ({
        ...presentPerson(row),
        at: at ? new Date(at).toISOString() : null,
      });
      return {
        readBy: readBy.map((r) => withTime(r, r.read_at)),
        deliveredTo: shown
          .filter((r) => !read.has(r.id))
          .map((r) => withTime(r, r.delivered_at)),
        waiting,
        receiptsHidden,
      };
    },

    /** Who reacted, with what: you first, then the newest (WhatsApp). */
    async reactions(userId: string, roomId: string, seq: number) {
      await views.assertCanRead(database, userId, roomId);
      const row = await loadMessage(roomId, seq);
      if (row.deleted_at) return { reactions: [] };
      const rows = await repository.listReactions(
        database,
        roomId,
        seq,
        MESSAGE_INFO_LIMIT,
        userId,
      );
      return {
        reactions: rows.map((r) => ({
          ...presentPerson(r),
          emoji: r.emoji,
          at: new Date(r.created_at).toISOString(),
        })),
      };
    },

    /** "Search in this chat": newest matches first, 30 at a time. */
    async search(
      userId: string,
      roomId: string,
      term: string,
      before: number | undefined,
    ) {
      await views.assertCanRead(database, userId, roomId);
      const page = await repository.searchMessages(
        database,
        userId,
        roomId,
        term,
        before ?? null,
        SEARCH_PAGE,
      );
      const cleared = await repository.clearedSeq(database, roomId, userId);
      return {
        messages: page.rows.map(presentMessage).filter((m) => m.seq > cleared),
        hasMore: page.hasMore,
      };
    },

    async list(
      userId: string,
      roomId: string,
      query: {
        before?: number;
        after?: number;
        around?: number;
        limit?: number;
      },
    ) {
      const ctx = await views.assertCanRead(database, userId, roomId);
      const limit = query.limit ?? CHAT_PAGE_SIZE;
      const key = [
        roomId,
        ctx.room.last_event_seq,
        query.around ?? "",
        query.after ?? "",
        query.before ?? "",
        limit,
      ].join(":");
      const page = await pageCache.fetch(
        key,
        () => readPage(roomId, query, limit),
        { tagsOf: pageSenderTags },
      );
      const [hidden, cleared] = await Promise.all([
        repository.hiddenSeqs(
          database,
          userId,
          roomId,
          page.messages.map((m) => m.seq),
        ),
        repository.clearedSeq(database, roomId, userId),
      ]);
      // A cleared chat starts after the cut: nothing older to load.
      const reachesCut =
        cleared > 0 && page.messages.some((m) => m.seq <= cleared);
      return {
        ...page,
        ...(reachesCut ? { hasMoreBefore: false, oldestSeq: null } : {}),
        messages:
          hidden.size > 0 || cleared > 0
            ? page.messages.filter((m) => m.seq > cleared && !hidden.has(m.seq))
            : page.messages,
        lastSeq: Number(ctx.room.last_seq),
        lastEventSeq: Number(ctx.room.last_event_seq),
      };
    },

    /** Everything new, edited, deleted, pinned or reacted to since `since`. */
    async changes(userId: string, roomId: string, since: number) {
      const ctx = await views.assertCanRead(database, userId, roomId);
      const lastEventSeq = Number(ctx.room.last_event_seq);
      const lastSeq = Number(ctx.room.last_seq);
      if (lastEventSeq - since > CHAT_CHANGES_MAX || since > lastEventSeq) {
        // Too far behind, or numbers went back (a failover lost the newest
        // events): reload the latest page instead.
        return { reset: true, messages: [], lastSeq, lastEventSeq };
      }
      const rows = await repository.listChangesSince(
        database,
        userId,
        roomId,
        since,
        CHAT_CHANGES_MAX,
      );
      if (rows.length > CHAT_CHANGES_MAX) {
        return { reset: true, messages: [], lastSeq, lastEventSeq };
      }
      const cleared = await repository.clearedSeq(database, roomId, userId);
      return {
        reset: false,
        messages: rows.map(presentMessage).filter((m) => m.seq > cleared),
        lastSeq,
        lastEventSeq,
      };
    },

    /**
     * Forwards messages to up to 5 chats, in order, as the person forwarding
     * (each chat's own rules apply: who may post, slow mode, requests). Files
     * go along without uploading again; the text loses its @mentions.
     */
    async forward(userId: string, input: ChatForwardRequest) {
      await views.assertCanRead(database, userId, input.fromRoomId);
      // The files picked in the media viewer; without them, all go.
      const only = input.attachmentIds && new Set(input.attachmentIds);
      const rows = [];
      for (const seq of [...new Set(input.seqs)].sort((a, b) => a - b)) {
        const row = await repository.findMessage(
          database,
          input.fromRoomId,
          seq,
        );
        // Files the sender deleted to free space do not go along.
        const files = (row?.attachments ?? []).filter(
          (a) => !a.removed && (!only || only.has(a.id)),
        );
        if (
          row &&
          row.kind === "text" &&
          !row.deleted_at &&
          (only ? files.length > 0 : row.body || files.length > 0)
        ) {
          rows.push({ ...row, attachments: files });
        }
      }
      if (rows.length === 0) throw ChatErrors.messageNotFound();
      const results = [];
      for (const roomId of [...new Set(input.toRoomIds)]) {
        let sent = 0;
        let error: string | null = null;
        for (const row of rows) {
          try {
            const files = {
              sourceRoomId: input.fromRoomId,
              sourceIds: (row.attachments ?? []).map((a) => a.id),
            };
            const attachmentIds = await database
              .transaction()
              .execute(async (trx) => {
                const bytes = await repository.bytesToForward(trx, files);
                if (bytes > 0) {
                  await space.assertCanStore(trx, {
                    userId,
                    roles: await listUserRoleNames(trx, userId),
                    bytes,
                  });
                }
                return await repository.copyUploadsForForward(trx, {
                  ...files,
                  ownerId: userId,
                  roomId,
                });
              });
            await this.send(
              userId,
              roomId,
              {
                clientId: crypto.randomUUID(),
                body: row.body,
                ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
              },
              // WhatsApp: your own message sent on is yours again, with no
              // "Forwarded" over it; someone else's, or one that was
              // already a forward, says so.
              { forwarded: row.sender_id !== userId || Boolean(row.forwarded) },
            );
            sent += 1;
          } catch (caught) {
            error =
              caught instanceof AppError
                ? caught.message
                : "This message couldn't be forwarded.";
            break;
          }
        }
        results.push({ roomId, sent, error });
      }
      return { results };
    },

    async send(
      userId: string,
      roomId: string,
      input: ChatSendMessageRequest,
      options: {
        forwarded?: boolean;
        /**
         * Runs once the message is saved, before anyone is told of it: a
         * chat just opened announces itself here, so the other person's
         * stream joins it before its first message arrives.
         */
        beforePublish?: () => Promise<void>;
        /**
         * A message that waited for its time: its files are held (`waiting`),
         * and it stops waiting in the transaction that saves it.
         */
        scheduled?: { stopWaiting: (trx: DatabaseExecutor) => Promise<void> };
      } = {},
    ) {
      if (Buffer.byteLength(input.body) > CHAT_BODY_MAX_BYTES) {
        throw new AppError(
          400,
          "CHAT_MESSAGE_TOO_LONG",
          "This message is too long.",
        );
      }
      const ctx = await views.assertCanRead(database, userId, roomId);
      const { room } = ctx;
      await assertCanPost(userId, ctx);

      const level = ROLE_LEVEL[ctx.role];
      const isStaff = level >= ROLE_LEVEL.staff;

      // Files: finished uploads of this sender for this chat. A retry of a
      // message already sent finds its files attached: return that message.
      const attachmentIds = [...new Set(input.attachmentIds ?? [])];
      const fileStatus = options.scheduled ? "waiting" : "ready";
      let attachments: ChatAttachmentRef[] = [];
      if (attachmentIds.length > 0) {
        if (!room.attachments_allowed && !ctx.canModerate) {
          throw ChatErrors.attachmentsOff();
        }
        const uploads = await repository.listReadyUploads(
          database,
          userId,
          roomId,
          attachmentIds,
          fileStatus,
        );
        if (uploads.length !== attachmentIds.length) {
          const already = await repository.findSeqByClient(
            database,
            roomId,
            userId,
            input.clientId,
          );
          if (already !== null) {
            return {
              message: presentMessage(await loadMessage(roomId, already)),
              duplicate: true,
            };
          }
          throw ChatErrors.uploadNotReady();
        }
        const byId = new Map(uploads.map((u) => [u.id, u]));
        attachments = attachmentIds.map((uploadId) => {
          const u = byId.get(uploadId)!;
          return {
            id: u.id,
            kind: u.kind,
            name: u.file_name,
            mimeType: u.mime_type,
            size: Number(u.size_bytes),
            width: u.width,
            height: u.height,
            durationMs: u.duration_ms,
            waveform: u.waveform,
          };
        });
      }

      // "Reply privately" (WhatsApp): this private chat's reply quotes a
      // group message of the person it is with (or your own), from a group
      // you can read. Checked before sending; saved on the message after.
      const privateQuote =
        input.replyToRoomId && input.replyToSeq !== undefined
          ? await checkPrivateQuote(
              userId,
              roomId,
              room.kind,
              input.replyToRoomId,
              input.replyToSeq,
            ).catch((error: unknown) => {
              // Gone since it was scheduled: sent without the quote, as a
              // reply in a group is.
              if (options.scheduled && error instanceof AppError) return null;
              throw error;
            })
          : null;

      const recipientOfRequest =
        room.kind === "direct" &&
        room.direct_status === "requested" &&
        room.requested_by !== userId;
      const maxBeforeAccept =
        room.kind === "direct" &&
        room.direct_status === "requested" &&
        room.requested_by === userId
          ? 1
          : null;

      const [sender] = await repository.getPeople(database, [userId]);
      const senderName = sender?.display_name ?? "Someone";
      const mentions = [...new Set(input.mentions ?? [])].filter(
        (id) => id !== userId,
      );
      const mentionAll =
        Boolean(input.mentionAll) && isStaff && room.kind !== "direct";
      const roomTitle =
        room.kind === "course" && room.course_id
          ? ((await access.courseGate(database, room.course_id))?.title ??
            "a group")
          : (room.title ?? "a chat");

      const id = crypto.randomUUID();
      const result = await repository.sendMessage(
        database,
        {
          roomId,
          id,
          senderId: userId,
          senderRole: ctx.role,
          clientId: input.clientId,
          kind: "text",
          body: input.body,
          // A private reply's quote is in another chat: set after sending.
          replyToSeq: input.replyToRoomId ? null : (input.replyToSeq ?? null),
          mentions,
          mentionAll,
          exemptLimits:
            isStaff ||
            isAssistantUserId(userId) ||
            isSystemNoticesUserId(userId),
          maxBeforeAccept,
          attachments,
          bySystem: Boolean(options.scheduled),
        },
        // In the same transaction as the message: its files are its own the
        // moment it exists (a failure after saving it used to leave them
        // `ready`, and the clean-up deleted a sent message's file a day
        // later), and a file that stopped being sendable meanwhile (deleted by
        // its sender, or sent in another message) cancels the message.
        async (trx, seq) => {
          if (attachments.length > 0) {
            const attached = await repository.attachUploads(
              trx,
              attachments.map((a) => a.id),
              roomId,
              seq,
              fileStatus,
            );
            if (attached !== attachments.length) {
              throw ChatErrors.uploadNotReady();
            }
          }
          if (options.forwarded) {
            await repository.markForwarded(trx, roomId, seq);
          }
          if (room.kind === "direct") {
            for (const save of runtime.directMessageSaving) {
              await save(trx, {
                roomId,
                seq,
                senderId: userId,
                clientId: input.clientId,
                body: input.body,
                hasFiles: attachments.length > 0,
                isReply: Boolean(input.replyToSeq),
                fromPage: input.fromPage ?? null,
              });
            }
          }
          await options.scheduled?.stopWaiting(trx);
        },
      );

      switch (result.outcome) {
        case "room_missing":
          throw ChatErrors.roomNotFound();
        case "locked":
          throw ChatErrors.locked();
        case "slow_mode":
          throw ChatErrors.slowMode(result.wait_seconds ?? 1);
        case "repeated":
          throw ChatErrors.repeated();
        case "awaiting_accept":
          throw ChatErrors.awaitingAccept();
        case "sent":
        case "duplicate":
          break;
      }

      const seq = Number(result.message_seq);
      if (result.outcome === "sent" && privateQuote) {
        await repository.markPrivateReply(database, roomId, seq, privateQuote);
      }
      const message = presentMessage(await loadMessage(roomId, seq));
      if (result.outcome === "sent") {
        await options.beforePublish?.();
        await publishMessage("message", message);
        for (const listener of runtime.messageSentListeners) {
          try {
            listener({ roomId, seq, senderId: userId });
          } catch (error) {
            runtime.logger.warn({ err: error }, "message listener failed");
          }
        }
        // Phone pushes: the notification worker decides who gets one.
        await queueMessagePush({
          roomId,
          messageId: id,
          seq,
          senderId: userId,
        }).catch(() => {
          // The message is sent; a lost push is not fatal.
        });
        // Replying to a request accepts it, as in WhatsApp.
        if (recipientOfRequest) {
          await acceptRequest(room.id);
        }
        if (room.kind !== "direct") {
          await notifyMentions(
            roomId,
            senderName,
            { id, seq, body: input.body },
            mentions,
            roomTitle,
          ).catch(() => {
            // The message is sent; a lost mention notification is not fatal.
          });
        }
      }
      // Your own message counts as read. One that went out by itself says
      // nothing about what its sender has seen.
      if (!options.scheduled) {
        receipts.add({ roomId, userId, readSeq: seq, deliveredSeq: seq });
      }
      return { message, duplicate: result.outcome === "duplicate" };
    },

    async edit(userId: string, roomId: string, seq: number, body: string) {
      if (Buffer.byteLength(body) > CHAT_BODY_MAX_BYTES) {
        throw new AppError(
          400,
          "CHAT_MESSAGE_TOO_LONG",
          "This message is too long.",
        );
      }
      const ctx = await views.assertCanRead(database, userId, roomId);
      const row = await loadMessage(roomId, seq);
      if (row.sender_id !== userId) throw ChatErrors.notYourMessage();
      if (row.deleted_at) throw ChatErrors.alreadyDeleted();
      // An assistant keeps its status cards up to date for as long as the
      // work runs; people's edits keep the window.
      if (
        !isAssistantUserId(userId) &&
        !isSystemNoticesUserId(userId) &&
        Date.now() - row.created_at.getTime() >
          CHAT_EDIT_WINDOW_MINUTES * 60_000
      ) {
        throw ChatErrors.editWindowOver();
      }
      await assertCanPost(userId, ctx);
      if (row.body === body) return { message: presentMessage(row) };
      await repository.changeMessage(
        database,
        roomId,
        seq,
        { kind: "edit", body },
        changing(ctx.room.kind, { roomId, seq, senderId: row.sender_id ?? "" }),
      );
      return { message: await reloadAndPublish(roomId, seq) };
    },

    /** Delete for everyone (own message, or as admin) or for me only. */
    async remove(
      userId: string,
      roomId: string,
      seq: number,
      scope: "everyone" | "me",
    ) {
      const ctx = await views.assertCanRead(database, userId, roomId);
      const row = await loadMessage(roomId, seq);
      if (scope === "me") {
        await repository.hideMessageFor(database, userId, roomId, seq);
        return { ok: true as const };
      }
      if (row.deleted_at) return { ok: true as const };
      const own = row.sender_id === userId;
      if (own) {
        if (
          Date.now() - row.created_at.getTime() >
          CHAT_DELETE_FOR_EVERYONE_HOURS * HOUR_MS
        ) {
          throw ChatErrors.deleteWindowOver();
        }
      } else {
        await assertCanActOnSender(userId, ctx, row.sender_id, row.sender_role);
      }
      await repository.changeMessage(
        database,
        roomId,
        seq,
        { kind: "delete", by: userId, reason: own ? "self" : "admin" },
        changing(ctx.room.kind, { roomId, seq, senderId: row.sender_id ?? "" }),
      );
      if (!own) {
        await repository.log(database, {
          actorId: userId,
          action: "message.delete",
          roomId,
          targetUserId: row.sender_id,
          seq,
        });
      }
      await reloadAndPublish(roomId, seq);
      return { ok: true as const };
    },

    /**
     * The sender deletes their own files to free storage space (Storage
     * settings). The message stays and shows "This file was deleted"; the
     * file stops counting at once and the retention job removes it (the
     * stored object stays while a forwarded copy uses it). Returns the
     * uploads deleted: only the person's own, not yet deleted ones.
     */
    async removeOwnFiles(userId: string, uploadIds: readonly string[]) {
      const changed = await database.transaction().execute(async (trx) => {
        const rows = await repository.markOwnUploadsRemoved(
          trx,
          userId,
          uploadIds,
        );
        const byMessage = new Map<
          string,
          { roomId: string; seq: number; ids: string[] }
        >();
        for (const row of rows) {
          if (row.message_seq === null) continue;
          const key = `${row.room_id}:${row.message_seq}`;
          const entry = byMessage.get(key) ?? {
            roomId: row.room_id,
            seq: Number(row.message_seq),
            ids: [],
          };
          entry.ids.push(row.id);
          byMessage.set(key, entry);
        }
        for (const message of byMessage.values()) {
          await repository.markAttachmentsRemoved(
            trx,
            message.roomId,
            message.seq,
            message.ids,
          );
        }
        return {
          ids: rows.map((row) => row.id),
          messages: [...byMessage.values()],
        };
      });
      // Everyone in the chat sees the change live (after the commit).
      for (const message of changed.messages) {
        await reloadAndPublish(message.roomId, message.seq).catch(
          () => undefined,
        );
      }
      return changed.ids;
    },

    async restore(userId: string, roomId: string, seq: number) {
      const ctx = await views.assertCanRead(database, userId, roomId);
      if (!ctx.canModerate) throw ChatErrors.notModerator();
      const row = await loadMessage(roomId, seq);
      if (
        !row.deleted_at ||
        row.deleted_reason !== "admin" ||
        row.body === "" ||
        Date.now() - row.deleted_at.getTime() > CHAT_RESTORE_DAYS * 24 * HOUR_MS
      ) {
        throw ChatErrors.notRestorable();
      }
      await repository.changeMessage(database, roomId, seq, {
        kind: "restore",
      });
      await repository.log(database, {
        actorId: userId,
        action: "message.restore",
        roomId,
        targetUserId: row.sender_id,
        seq,
      });
      return { message: await reloadAndPublish(roomId, seq) };
    },

    async pin(userId: string, roomId: string, seq: number, pinned: boolean) {
      const ctx = await views.assertCanRead(database, userId, roomId);
      // Group admins pin in groups; either person pins in a private chat.
      if (ctx.room.kind !== "direct" && !ctx.canModerate)
        throw ChatErrors.notModerator();
      const row = await loadMessage(roomId, seq);
      if (row.deleted_at) throw ChatErrors.alreadyDeleted();
      if (pinned === (row.pinned_at !== null))
        return { message: presentMessage(row) };
      if (
        pinned &&
        (await repository.countPinnedMessages(database, roomId)) >=
          CHAT_MAX_PINNED_MESSAGES
      ) {
        throw ChatErrors.pinLimit(CHAT_MAX_PINNED_MESSAGES);
      }
      await repository.changeMessage(
        database,
        roomId,
        seq,
        pinned ? { kind: "pin", by: userId } : { kind: "unpin" },
      );
      return { message: await reloadAndPublish(roomId, seq) };
    },

    async react(
      userId: string,
      roomId: string,
      seq: number,
      emoji: string | null,
    ) {
      if (emoji !== null && !EMOJI.test(emoji))
        throw ChatErrors.invalidReaction();
      const ctx = await views.assertCanRead(database, userId, roomId);
      if (
        !ctx.canModerate &&
        views.activeRestriction(ctx.restrictions, roomId, ["ban", "mute"])
      ) {
        throw ChatErrors.muted(null);
      }
      const row = await loadMessage(roomId, seq);
      if (row.deleted_at) throw ChatErrors.alreadyDeleted();
      await repository.setReaction(database, roomId, seq, userId, emoji);
      const version = await repository.changeMessage(database, roomId, seq, {
        kind: "recount_reactions",
      });
      const message = presentMessage(await loadMessage(roomId, seq));
      // The author hears about it (phone and web push), as in WhatsApp.
      if (emoji !== null && row.sender_id && row.sender_id !== userId) {
        try {
          await queueReactionPush({
            roomId,
            messageId: row.id,
            seq,
            senderId: userId,
            reaction: { emoji },
          });
        } catch {
          // The reaction is saved; a lost push is not fatal.
        }
      }
      updates.submit(`${roomId}:${seq}`, version ?? 0, async () => {
        // The newest state when the window ends.
        const latest = presentMessage(await loadMessage(roomId, seq));
        await publishMessage("update", latest);
      });
      return { message };
    },

    async star(userId: string, roomId: string, seq: number, starred: boolean) {
      await views.assertCanRead(database, userId, roomId);
      await loadMessage(roomId, seq);
      if (
        starred &&
        (await repository.countOtherStars(database, userId, roomId, seq)) >=
          MAX_STARS
      ) {
        throw ChatErrors.tooManyStars(MAX_STARS);
      }
      await repository.setStar(database, userId, roomId, seq, starred);
      return { ok: true as const };
    },

    /**
     * Only from chats the person may read now: a star outlives their access
     * (a refund, a ban, being removed), and is listed again when they are
     * let back in.
     */
    async listStars(userId: string) {
      const roomIds = await views.filterReadableRooms(
        database,
        userId,
        await repository.listStarredRoomIds(database, userId),
      );
      const rows = await repository.listStars(
        database,
        userId,
        roomIds,
        STARS_LISTED,
      );
      return {
        messages: rows.map((row) => ({
          ...presentMessage(row),
          roomTitle: row.course_title ?? row.room_title ?? "Chat",
          starredAt: row.starred_at.toISOString(),
        })),
      };
    },

    /** Queues read/delivered positions (written in batches). */
    receipts(
      userId: string,
      entries: ReadonlyArray<{
        roomId: string;
        readSeq?: number;
        deliveredSeq?: number;
      }>,
    ) {
      for (const entry of entries) {
        receipts.add({
          roomId: entry.roomId,
          userId,
          readSeq: entry.readSeq ?? 0,
          deliveredSeq: entry.deliveredSeq ?? 0,
        });
      }
      return { ok: true as const };
    },

    /** "typing…" and "recording audio…": private chats and team groups
     * only; nothing is stored. */
    async typing(
      userId: string,
      roomId: string,
      activity?: ChatTypingActivity,
    ) {
      const ctx = await views.assertCanRead(database, userId, roomId);
      if (ctx.room.kind === "course") throw ChatErrors.wrongRoomKind();
      const [person] = await repository.getPeople(database, [userId]);
      await repository.publish(
        database,
        encodeChatEvent({
          type: "typing",
          roomId,
          userId,
          name: person?.display_name ?? "",
          activity,
        }),
      );
      return { ok: true as const };
    },
  };

  /** Moderators act only on people below them; helpers only on learners. */
  async function assertCanActOnSender(
    userId: string,
    ctx: RoomAccess,
    senderId: string | null,
    senderRole: string,
  ) {
    const isHelperAction = ctx.isHelper && !ctx.canModerate;
    if (!ctx.canModerate && !isHelperAction) throw ChatErrors.notModerator();
    if (!senderId) return;
    const currentRole = await access.roleIn(
      database,
      senderId,
      ctx.room,
      await repository.findMember(database, ctx.room.id, senderId),
    );
    const targetLevel = Math.max(
      ROLE_LEVEL[currentRole],
      ROLE_LEVEL[(senderRole as keyof typeof ROLE_LEVEL) ?? "learner"] ?? 1,
    );
    if (targetLevel >= ROLE_LEVEL[ctx.role]) throw ChatErrors.targetOutranks();
    if (isHelperAction && targetLevel > ROLE_LEVEL.learner) {
      throw ChatErrors.targetOutranks();
    }
  }

  /** As the Accept button (direct.service accept): the chat and the replier. */
  async function acceptRequest(roomId: string) {
    const updated = await repository.acceptDirectRequest(database, roomId);
    if (updated) {
      await repository.publish(
        database,
        encodeChatEvent({
          type: "room",
          roomId,
          eventSeq: Number(updated.last_event_seq),
        }),
      );
    }
  }
}

export type MessagesService = ReturnType<typeof createMessagesService>;
