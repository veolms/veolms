import {
  VEO_CONVERSATION_LIMITS,
  type ChatMessage,
  type VeoConversationMessage,
  type VeoConversationReply,
  type VeoConversationResponse,
  type VeoConversationsQuery,
  type VeoConversationsResponse,
  type VeoConversationSummary,
} from "@veolms/contracts";
import { VEO_AGENT_USER_ID, type Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";
import { z } from "zod";

import { httpError } from "../../lib/errors.ts";
import { createAcademyBrandService } from "../academy/academy-brand.service.ts";
import { hasAcademyPermission } from "../authorization/index.ts";
import type { ChatAssistantBridge } from "../chat/index.ts";
import { presentCard } from "./veo-agent.cards.ts";
import * as conversations from "./veo-agent.conversations.repository.ts";
import type { ConversationRow } from "./veo-agent.conversations.repository.ts";
import { stableId } from "./veo-agent.ids.ts";
import { teamMessageText } from "./veo-agent.notify-text.ts";
import { notYours, speakIf } from "./veo-agent.quiet.ts";
import * as repo from "./veo-agent.repository.ts";

const notFound = () =>
  httpError(404, "VEO_CONVERSATION_NOT_FOUND", "We can't find that chat.");

/** Shown in the page; everything else is only ever downloaded. */
const SHOWN = /^(image\/(png|jpeg|webp|gif)|audio\/|video\/)/;

const cursorSchema = z.strictObject({
  at: z.string().max(60),
  roomId: z.uuid(),
});

const cursorOf = (row: ConversationRow) =>
  Buffer.from(
    JSON.stringify({ at: row.active_at, roomId: row.room_id }),
  ).toString("base64url");

function readCursor(cursor: string) {
  try {
    const read = cursorSchema.parse(
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
    );
    if (Number.isNaN(Date.parse(read.at))) throw new Error("not a time");
    return read;
  } catch {
    throw httpError(400, "VEO_CONVERSATION_CURSOR", "This list has changed.");
  }
}

function summaryOf(
  row: ConversationRow,
  viewerId: string,
): VeoConversationSummary {
  return {
    roomId: row.room_id,
    person: {
      id: row.user_id,
      name: row.name ?? "Someone",
      avatarUrl: row.avatar,
    },
    last: {
      from: row.last_is_team
        ? "team"
        : row.last_sender === row.user_id
          ? "person"
          : "veo",
      text: row.last_body,
      at: row.last_at.toISOString(),
    },
    takenOver: row.taken_at
      ? {
          name: row.taken_name,
          mine: row.taken_by === viewerId,
          since: row.taken_at.toISOString(),
        }
      : null,
  };
}

/**
 * The support team reads chats with the agent and answers in its place. Only
 * messages from after the person was told so, and never a team member's chat.
 */
export function createVeoConversations({
  database,
  chat,
  logger,
}: {
  database: Kysely<Database>;
  chat: Pick<ChatAssistantBridge, "messagesBefore" | "openFile" | "send">;
  logger: Pick<FastifyBaseLogger, "warn">;
}) {
  /** Who did what in whose chat; never what was said. */
  const audit = (userId: string, roomId: string, action: string, id?: string) =>
    repo.insertAudit(database, {
      userId,
      roomId,
      action,
      ...(id ? { detail: { id } } : {}),
    });

  async function open(roomId: string) {
    const row = await conversations.findConversation(database, roomId);
    if (!row) throw notFound();
    return row;
  }

  const nameOf = async (userId: string) =>
    (
      await database
        .selectFrom("users")
        .select("display_name")
        .where("id", "=", userId)
        .executeTakeFirstOrThrow()
    ).display_name ?? "The team";

  /** Joining and leaving are saved already: the line in the chat may fail. */
  const announce = async (
    roomId: string,
    { handoff, taken }: { handoff: number; taken: boolean },
    body: string,
  ) => {
    const clientId = stableId(
      `${taken ? "joined" : "left"}-${roomId}-${handoff}`,
    );
    await speakIf({ type: "line", handoff, taken }, clientId, () =>
      chat.send(VEO_AGENT_USER_ID, roomId, { clientId, body }),
    ).catch((error) => {
      logger.warn({ err: error, roomId }, "veo conversation line failed");
    });
  };

  function present(
    row: ConversationRow,
    message: ChatMessage,
    writers: Map<number, string | null>,
  ): VeoConversationMessage {
    const isTeam = writers.has(message.seq);
    return {
      seq: message.seq,
      from: isTeam
        ? "team"
        : message.sender?.id === row.user_id
          ? "person"
          : "veo",
      name: writers.get(message.seq) ?? null,
      body: message.body,
      deleted: message.deleted !== null,
      at: message.createdAt,
      files: message.attachments.map((file) => ({
        id: file.id,
        kind: file.kind,
        name: file.name,
        size: file.size,
        transcript: file.transcript ?? null,
        url: `/v1/veo-agent/conversations/${row.room_id}/files/${file.id}`,
      })),
    };
  }

  async function messagesOf(row: ConversationRow, before?: number) {
    const from = Number(row.from_seq);
    const page = await chat.messagesBefore(
      row.room_id,
      before ?? null,
      VEO_CONVERSATION_LIMITS.messages,
    );
    const earlier = await conversations.withEarlierWords(
      database,
      row.room_id,
      from,
      page.messages.map((message) => message.seq),
    );
    const readable = page.messages.filter(
      (message) =>
        message.seq >= from &&
        !earlier.has(message.seq) &&
        // An answer to an earlier message may repeat its words.
        (message.sender?.id !== VEO_AGENT_USER_ID ||
          message.replyTo === null ||
          message.replyTo.seq >= from),
    );
    const writers = await conversations.teamWriters(
      database,
      row.room_id,
      readable.map((message) => message.seq),
    );
    return {
      messages: readable.map((message) => present(row, message, writers)),
      olderBefore:
        page.hasMore && page.messages[0]!.seq > from
          ? page.messages[0]!.seq
          : null,
    };
  }

  async function detail(
    viewerId: string,
    row: ConversationRow,
    before?: number,
  ): Promise<VeoConversationResponse> {
    const [page, cards] = await Promise.all([
      messagesOf(row, before),
      conversations.openCards(database, row.room_id, Number(row.from_seq)),
    ]);
    return {
      conversation: summaryOf(row, viewerId),
      ...page,
      cards: cards.map((card) =>
        presentCard(card, { isTeam: false, isSupport: true }),
      ),
    };
  }

  return {
    async list(
      viewerId: string,
      query: VeoConversationsQuery,
    ): Promise<VeoConversationsResponse> {
      const rows = await conversations.listConversations(database, {
        viewerId,
        q: query.q ?? "",
        state: query.state ?? "all",
        after: query.cursor ? readCursor(query.cursor) : null,
        limit: VEO_CONVERSATION_LIMITS.page + 1,
      });
      const page = rows.slice(0, VEO_CONVERSATION_LIMITS.page);
      return {
        conversations: page.map((row) => summaryOf(row, viewerId)),
        nextCursor: rows.length > page.length ? cursorOf(page.at(-1)!) : null,
      };
    },

    async get(viewerId: string, roomId: string, before?: number) {
      const row = await open(roomId);
      // Once an hour: an open chat is asked for again and again.
      if (
        before === undefined &&
        !(await conversations.hasReadLately(database, viewerId, roomId))
      ) {
        await audit(viewerId, roomId, "staff_read");
      }
      return await detail(viewerId, row, before);
    },

    async file(viewerId: string, roomId: string, uploadId: string) {
      const row = await open(roomId);
      const seq = await conversations.fileSeq(database, roomId, uploadId);
      if (seq === null || seq < Number(row.from_seq)) throw notFound();
      // Chat itself refuses the files of a deleted message.
      const file = await chat.openFile(VEO_AGENT_USER_ID, roomId, uploadId);
      if (!file) throw notFound();
      await audit(viewerId, roomId, "staff_file", uploadId);
      return { ...file, shown: SHOWN.test(file.mimeType) };
    },

    async takeOver(viewerId: string, roomId: string) {
      const row = await open(roomId);
      const taken = await conversations.takeOver(database, roomId, viewerId);
      if (taken === "gone") throw notFound();
      if (taken === "taken") {
        const { taken_name: name } = await open(roomId);
        throw httpError(
          409,
          "VEO_CONVERSATION_TAKEN",
          `${name ?? "A colleague"} is answering here already.`,
        );
      }
      if (taken.isNew) {
        await announce(
          row.room_id,
          { handoff: taken.handoff, taken: true },
          `${await nameOf(viewerId)} from the team is here now and will answer you. I'll stay quiet until they are done.`,
        );
        await audit(viewerId, roomId, "staff_take_over");
      }
      return await detail(viewerId, await open(roomId));
    },

    /** Admins may end a colleague's too: that person may be gone. */
    async handBack(viewerId: string, roomId: string) {
      const row = await open(roomId);
      const back = await conversations.handBack(
        database,
        roomId,
        viewerId,
        await hasAcademyPermission(
          database,
          viewerId,
          "platform.settings.update",
        ),
      );
      if (back === "gone") throw notFound();
      if (back === "other") {
        throw httpError(
          403,
          "VEO_CONVERSATION_NOT_YOURS",
          "Only the colleague who answers here, or an admin, can hand it back.",
        );
      }
      if (back.isNew) {
        await announce(
          roomId,
          { handoff: back.handoff, taken: false },
          "The team is done here, so I'm back. Tell me if you need anything else.",
        );
        await audit(viewerId, roomId, "staff_hand_back");
      }
      // Not read again: one its learner cleared is no longer listed now.
      return await detail(viewerId, {
        ...row,
        taken_by: null,
        taken_at: null,
        taken_name: null,
      });
    },

    async reply(viewerId: string, roomId: string, reply: VeoConversationReply) {
      const row = await open(roomId);
      if (!row.taken_at || row.taken_by !== viewerId) {
        throw notYours();
      }
      const [name, brand] = await Promise.all([
        nameOf(viewerId),
        createAcademyBrandService({ database }).getBrand(),
      ]);
      const clientId = stableId(`staff-${viewerId}-${reply.clientId}`);
      // It may have been handed back, or to a colleague, just now.
      const sent = await speakIf(
        { type: "operator", userId: viewerId },
        clientId,
        () =>
          chat.send(VEO_AGENT_USER_ID, roomId, {
            clientId,
            body: teamMessageText(name, brand.name, reply.body),
          }),
      );
      await repo.insertTeamMessage(database, {
        roomId,
        seq: sent.message.seq,
        ticketId: null,
        senderId: viewerId,
      });
      await conversations.noteStaffMessage(database, roomId, viewerId);
      if (!sent.duplicate) await audit(viewerId, roomId, "staff_reply");
      return await detail(viewerId, await open(roomId));
    },
  };
}

export type VeoConversations = ReturnType<typeof createVeoConversations>;
