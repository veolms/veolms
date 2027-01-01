import {
  CHAT_BODY_MAX_BYTES,
  CHAT_SCHEDULED_HOLD_SECONDS,
  type ChatScheduledMessage,
  type ChatScheduleMessageRequest,
  type ChatUpdateScheduledRequest,
} from "@veolms/contracts";
import { isAssistantUserId } from "@veolms/database";

import { AppError } from "../../../lib/errors.ts";
import {
  createMessagesService,
  type MessagesService,
} from "../messages/messages.service.ts";
import { encodeChatEvent } from "../realtime/chat-bus.ts";
import { ChatErrors } from "../shared/chat.errors.ts";
import { chatUploadUrl } from "../shared/chat.presenters.ts";
import { createRoomViews } from "../shared/chat.room-views.ts";
import type { ChatRuntime } from "../shared/chat.runtime.ts";
import {
  createScheduledRepository,
  type ScheduledRow,
} from "./scheduled.repository.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The window's calendar shows about a year. */
const FURTHEST_MS = 370 * DAY_MS;
/** A claim this old belongs to a server that died. */
const CLAIM_SECONDS = 120;
/** Slow mode or a short fault: looked at again after this long. */
const RETRY_MS = 30_000;
/** A fault that lasts a day after its time is told to the sender. */
const GIVE_UP_MS = DAY_MS;
/** Undo after Delete works at least this long. */
const UNDO_MS = 10 * 60 * 1000;
const BATCH = 20;

/** Why a message stays in the list as "Not sent", in one plain sentence. */
const PROBLEMS: Record<string, string> = {
  CHAT_ROOM_NOT_FOUND: "This chat does not exist any more.",
  CHAT_NO_ACCESS: "You are not in this chat any more.",
  CHAT_BANNED: "You were removed from this chat.",
  CHAT_MUTED: "You can't send messages in this chat now.",
  CHAT_LOCKED: "Nobody can send messages in this chat now.",
  CHAT_ADMINS_ONLY: "Only admins can send messages in this chat.",
  CHAT_JOIN_COURSE_FIRST: "Join this course to send messages in its group.",
  CHAT_ATTACHMENTS_OFF: "Files can't be sent in this chat.",
  CHAT_UPLOAD_NOT_READY: "A file of this message was deleted.",
  CHAT_BLOCKED: "You can't send messages to this person.",
  CHAT_REQUEST_DECLINED: "You can't send messages to this person.",
  CHAT_DIRECT_NOT_ALLOWED: "You can't send messages to this person.",
  CHAT_REQUEST_PENDING: "This person has not accepted your first message yet.",
  CHAT_SCHEDULE_NOT_ALLOWED: "You can't send messages later any more.",
};
const OTHER_PROBLEM = "It could not be sent.";

/** Worth another try by itself: slow mode, or something that broke. */
function isPassing(error: unknown): boolean {
  return (
    !(error instanceof AppError) ||
    error.statusCode === 429 ||
    error.statusCode >= 500
  );
}

/**
 * Messages sent later. The one rule that keeps them from going out twice:
 * the row is deleted in the transaction that saves the sent message, and
 * only by the one that holds its claim. A row that is still there was not
 * sent; a change to it takes the claim away.
 */
export function createScheduledService(
  runtime: ChatRuntime,
  messages: MessagesService = createMessagesService(runtime),
) {
  const { database, repository, access } = runtime;
  const waiting = createScheduledRepository();
  const views = createRoomViews(runtime);

  async function assertMaySchedule(userId: string) {
    if (!(await access.maySchedule(database, userId))) {
      throw ChatErrors.scheduleNotAllowed();
    }
  }

  /** Not in the chats with an assistant, which have commands of their own. */
  async function assertRoomTakesLater(roomId: string, kind: string) {
    if (kind !== "direct") return;
    const members = await repository.listMembersOf(database, roomId);
    if (members.some((member) => isAssistantUserId(member.user_id))) {
      throw ChatErrors.scheduleNotAllowed();
    }
  }

  function checkBody(body: string) {
    if (Buffer.byteLength(body) > CHAT_BODY_MAX_BYTES) {
      throw new AppError(
        400,
        "CHAT_MESSAGE_TOO_LONG",
        "This message is too long.",
      );
    }
  }

  function checkTime(sendAt: string): Date {
    const time = new Date(sendAt);
    if (time.getTime() <= Date.now()) throw ChatErrors.scheduleTimeOver();
    if (time.getTime() > Date.now() + FURTHEST_MS) {
      throw ChatErrors.scheduleTooFar();
    }
    return time;
  }

  /** The person's other devices show the same list. */
  async function tellSender(userId: string) {
    await repository
      .publish(database, encodeChatEvent({ type: "scheduled", userId }))
      .catch(() => {
        // The change is saved; the list also reloads when it is opened.
      });
  }

  async function present(
    userId: string,
    rows: readonly ScheduledRow[],
  ): Promise<ChatScheduledMessage[]> {
    if (rows.length === 0) return [];
    const [files, roomRows, restrictions] = await Promise.all([
      waiting.listFiles(
        database,
        userId,
        rows.flatMap((row) => row.attachment_ids),
      ),
      repository.listRoomsForUser(database, userId, [
        ...new Set(rows.map((row) => row.room_id)),
      ]),
      repository.listActiveRestrictions(database, userId),
    ]);
    const rooms = new Map(
      (await views.summaries(database, userId, roomRows, restrictions)).map(
        (room) => [room.id, room],
      ),
    );
    const byId = new Map(files.map((file) => [file.id, file]));
    return rows.map((row) => {
      const room = rooms.get(row.room_id);
      const attachments = row.attachment_ids.flatMap((id) => {
        const file = byId.get(id);
        return file
          ? [
              {
                id,
                kind: file.kind,
                name: file.file_name,
                mimeType: file.mime_type,
                size: Number(file.size_bytes),
                width: file.width,
                height: file.height,
                durationMs: file.duration_ms,
                waveform: file.waveform,
                url: chatUploadUrl(id),
              },
            ]
          : [];
      });
      const problem =
        attachments.length < row.attachment_ids.length
          ? "CHAT_UPLOAD_NOT_READY"
          : row.failed_code;
      return {
        id: row.id,
        clientId: row.client_id,
        roomId: row.room_id,
        room: {
          title: room?.title ?? "Chat",
          kind: room?.kind ?? "direct",
          iconUrl: room?.iconUrl ?? null,
          peer: room?.peer ?? null,
        },
        body: row.body,
        mentions: row.mentions,
        mentionAll: row.mention_all,
        attachments,
        sendAt: row.send_at.toISOString(),
        problem: problem ? (PROBLEMS[problem] ?? OTHER_PROBLEM) : null,
      };
    });
  }

  const presentOne = async (userId: string, row: ScheduledRow) => ({
    scheduled: (await present(userId, [row]))[0]!,
  });

  /** Mentions whose "@name" was taken out of the text go with it. */
  async function mentionsLeft(
    trx: Parameters<typeof repository.getPeople>[0],
    row: ScheduledRow,
    body: string,
  ) {
    const people = await repository.getPeople(trx, row.mentions);
    return people
      .filter((person) => body.includes(`@${person.display_name}`))
      .map((person) => person.id);
  }

  /** Someone's own waiting message, locked, and not on its way out. */
  async function lockForChange(
    trx: Parameters<typeof waiting.lockOwn>[0],
    userId: string,
    id: string,
  ) {
    const row = await waiting.lockOwn(trx, userId, id);
    if (!row) throw ChatErrors.scheduledGone();
    if (row.claimed_until && row.claimed_until.getTime() > Date.now()) {
      throw ChatErrors.scheduledSending();
    }
    return row;
  }

  async function checkLimit(
    trx: Parameters<typeof waiting.countWaiting>[0],
    userId: string,
  ) {
    const { max_scheduled_per_person: limit } =
      await repository.getSettings(trx);
    const count = await waiting.countWaiting(trx, userId);
    if (count >= limit) throw ChatErrors.scheduleLimit(limit, count);
  }

  /** Sends one claimed message through the chat's own `send`. */
  async function deliver(row: ScheduledRow, token: string) {
    // The same id at every try: the chat knows a message it already has.
    const sent = await messages.send(
      row.sender_id,
      row.room_id,
      {
        clientId: row.client_id,
        body: row.body,
        ...(row.reply_to_seq !== null
          ? { replyToSeq: Number(row.reply_to_seq) }
          : {}),
        ...(row.reply_to_room_id
          ? { replyToRoomId: row.reply_to_room_id }
          : {}),
        mentions: row.mentions,
        mentionAll: row.mention_all,
        attachmentIds: row.attachment_ids,
      },
      {
        scheduled: {
          stopWaiting: async (trx) => {
            if (!(await waiting.removeClaimed(trx, row.id, token))) {
              throw ChatErrors.scheduledSending();
            }
          },
        },
      },
    );
    // The chat already had it (it came through another way): nothing waits.
    if (sent.duplicate) await waiting.removeClaimed(database, row.id, token);
    return sent;
  }

  /** The rules that are about sending later, asked again at its time. */
  async function assertSenderStillMay(userId: string) {
    const [sender] = await repository.getPeople(database, [userId]);
    if (!sender || sender.is_deleted) throw ChatErrors.scheduleNotAllowed();
    await assertMaySchedule(userId);
  }

  async function sendClaimed(row: ScheduledRow, token: string) {
    try {
      if (!(await waiting.renewClaim(database, row.id, token, CLAIM_SECONDS))) {
        return false;
      }
      await assertSenderStillMay(row.sender_id);
      await deliver(row, token);
      return true;
    } catch (error) {
      const passing = isPassing(error);
      if (passing && !(error instanceof AppError)) {
        runtime.logger.error(
          { err: error, scheduledId: row.id },
          "A message for later could not be sent",
        );
      }
      const tooLate = Date.now() - row.send_at.getTime() > GIVE_UP_MS;
      // Does nothing when the message was sent and only the news of it failed.
      await waiting.release(
        database,
        row.id,
        token,
        passing && !tooLate
          ? { next_try_at: new Date(Date.now() + RETRY_MS) }
          : { failed_code: error instanceof AppError ? error.code : "FAILED" },
      );
      return false;
    } finally {
      await tellSender(row.sender_id);
    }
  }

  return {
    async list(userId: string) {
      await assertMaySchedule(userId);
      const [rows, settings] = await Promise.all([
        waiting.list(database, userId),
        repository.getSettings(database),
      ]);
      return {
        messages: await present(userId, rows),
        limit: settings.max_scheduled_per_person,
      };
    },

    async create(userId: string, input: ChatScheduleMessageRequest) {
      await assertMaySchedule(userId);
      checkBody(input.body);
      // The answer to an earlier try was lost: the same message, not another.
      const before = await waiting.findByClient(
        database,
        userId,
        input.clientId,
      );
      if (before && !before.deleted_at) return presentOne(userId, before);
      if (
        before ||
        (await repository.findSeqByClient(
          database,
          input.roomId,
          userId,
          input.clientId,
        )) !== null
      ) {
        throw ChatErrors.scheduledGone();
      }

      const sendAt = checkTime(input.sendAt);
      const { room, canModerate } = await messages.assertCanPostIn(
        userId,
        input.roomId,
      );
      await assertRoomTakesLater(room.id, room.kind);
      const attachmentIds = [...new Set(input.attachmentIds ?? [])];
      if (attachmentIds.length > 0 && !room.attachments_allowed && !canModerate)
        throw ChatErrors.attachmentsOff();

      const row = await database.transaction().execute(async (trx) => {
        await waiting.lockSender(trx, userId);
        // The same request, sent again before the first one was answered.
        const twin = await waiting.findByClient(trx, userId, input.clientId);
        if (twin?.deleted_at) throw ChatErrors.scheduledGone();
        if (twin) return twin;
        await checkLimit(trx, userId);
        const held = await waiting.moveFiles(
          trx,
          { senderId: userId, roomId: room.id, ids: attachmentIds },
          "ready",
          "waiting",
        );
        if (held !== attachmentIds.length) throw ChatErrors.uploadNotReady();
        return waiting.insert(trx, {
          sender_id: userId,
          room_id: room.id,
          client_id: input.clientId,
          body: input.body,
          reply_to_seq: input.replyToSeq ?? null,
          reply_to_room_id: input.replyToRoomId ?? null,
          mentions: [...new Set(input.mentions ?? [])],
          mention_all: input.mentionAll ?? false,
          attachment_ids: attachmentIds,
          send_at: sendAt,
          next_try_at: sendAt,
          claim_token: null,
          claimed_until: null,
          failed_code: null,
          held_until: null,
          deleted_at: null,
        });
      });
      await tellSender(userId);
      return presentOne(userId, row);
    },

    async update(
      userId: string,
      id: string,
      input: ChatUpdateScheduledRequest,
    ) {
      await assertMaySchedule(userId);
      if (input.body !== undefined) checkBody(input.body);
      const sendAt =
        input.sendAt === undefined ? null : checkTime(input.sendAt);
      const row = await database.transaction().execute(async (trx) => {
        const current = await lockForChange(trx, userId, id);
        if (current.deleted_at) throw ChatErrors.scheduledGone();
        const files = input.attachmentIds
          ? [...new Set(input.attachmentIds)]
          : current.attachment_ids;
        const body = input.body ?? current.body;
        if (!body && files.length === 0) {
          throw new AppError(
            400,
            "CHAT_MESSAGE_EMPTY",
            "A message needs text or a file.",
          );
        }
        const owner = { senderId: userId, roomId: current.room_id };
        const added = files.filter(
          (file) => !current.attachment_ids.includes(file),
        );
        const dropped = current.attachment_ids.filter(
          (file) => !files.includes(file),
        );
        const held = await waiting.moveFiles(
          trx,
          { ...owner, ids: added },
          "ready",
          "waiting",
        );
        if (held !== added.length) throw ChatErrors.uploadNotReady();
        await waiting.moveFiles(
          trx,
          { ...owner, ids: dropped },
          "waiting",
          "ready",
        );
        return waiting.update(trx, id, {
          body,
          attachment_ids: files,
          ...(input.body !== undefined
            ? {
                mentions: input.mentions
                  ? [...new Set(input.mentions)]
                  : await mentionsLeft(trx, current, body),
                mention_all:
                  (input.mentionAll ?? current.mention_all) &&
                  /(^|\s)@everyone\b/.test(body),
              }
            : {}),
          ...(sendAt
            ? { send_at: sendAt, next_try_at: sendAt, failed_code: null }
            : {}),
          // Not named: another change, while the files still go up.
          ...(input.uploading === undefined
            ? {}
            : {
                held_until: input.uploading
                  ? new Date(Date.now() + CHAT_SCHEDULED_HOLD_SECONDS * 1000)
                  : null,
              }),
          // A server that was slow with an old claim can no longer send it.
          claim_token: null,
          claimed_until: null,
        });
      });
      await tellSender(userId);
      return presentOne(userId, row);
    },

    /** Gone from the list at once; Undo brings it back for a while. */
    async remove(userId: string, id: string) {
      await assertMaySchedule(userId);
      await database.transaction().execute(async (trx) => {
        const row = await lockForChange(trx, userId, id);
        if (row.deleted_at) return;
        await waiting.update(trx, id, {
          deleted_at: new Date(),
          claim_token: null,
          claimed_until: null,
        });
      });
      await tellSender(userId);
      return { ok: true as const };
    },

    async restore(userId: string, id: string) {
      await assertMaySchedule(userId);
      const row = await database.transaction().execute(async (trx) => {
        await waiting.lockSender(trx, userId);
        const current = await lockForChange(trx, userId, id);
        if (!current.deleted_at) return current;
        // Too late: its words and files are gone already.
        if (!current.body && current.attachment_ids.length === 0) {
          throw ChatErrors.scheduledGone();
        }
        await checkLimit(trx, userId);
        return waiting.update(trx, id, { deleted_at: null });
      });
      await tellSender(userId);
      return presentOne(userId, row);
    },

    /** The same send as at its time, for the person who asked: they see why not. */
    async sendNow(userId: string, id: string) {
      await assertMaySchedule(userId);
      const token = crypto.randomUUID();
      const row = await database.transaction().execute(async (trx) => {
        const current = await lockForChange(trx, userId, id);
        if (current.deleted_at) throw ChatErrors.scheduledGone();
        return waiting.update(trx, id, {
          claim_token: token,
          claimed_until: new Date(Date.now() + CLAIM_SECONDS * 1000),
          held_until: null,
        });
      });
      try {
        await deliver(row, token);
      } catch (error) {
        // It waits on for its time, as before; or it was sent, and only what
        // comes after that failed.
        const waits = await waiting.release(database, id, token);
        // Not waiting under this claim says nothing: it may be taken back.
        if (
          !waits &&
          !(error instanceof AppError) &&
          (await repository.findSeqByClient(
            database,
            row.room_id,
            userId,
            row.client_id,
          )) !== null
        ) {
          return { ok: true as const };
        }
        const code = error instanceof AppError ? error.code : "";
        throw PROBLEMS[code] && error instanceof AppError
          ? new AppError(error.statusCode, code, PROBLEMS[code])
          : error;
      } finally {
        await tellSender(userId);
      }
      return { ok: true as const };
    },

    /**
     * One look by the timed job: sends what is due and forgets what was
     * deleted. Any number of servers may do this at the same time.
     */
    async sendDue(shouldStop: () => boolean = () => false): Promise<number> {
      await waiting.purgeDeleted(database, new Date(Date.now() - UNDO_MS));
      let sent = 0;
      while (!shouldStop()) {
        const token = crypto.randomUUID();
        const rows = await waiting.claimDue(
          database,
          token,
          BATCH,
          CLAIM_SECONDS,
        );
        for (const row of rows) {
          if (shouldStop()) {
            // The server is closing: the next one need not wait for the claim.
            await waiting.release(database, row.id, token);
          } else if (await sendClaimed(row, token)) sent += 1;
        }
        if (rows.length < BATCH) break;
      }
      return sent;
    },
  };
}

export type ScheduledService = ReturnType<typeof createScheduledService>;
