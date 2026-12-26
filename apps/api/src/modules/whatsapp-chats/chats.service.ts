import {
  WHATSAPP_CHAT_MESSAGES_PAGE_SIZE,
  WHATSAPP_CHATS_PAGE_SIZE,
  type WhatsAppChat,
  type WhatsAppChatListQuery,
  type WhatsAppChatListResponse,
  type WhatsAppChatMessagesResponse,
  type WhatsAppChatSummary,
  type SendWhatsAppChatMessageRequest,
  type SendWhatsAppChatTemplateRequest,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { AppServices, WhatsAppSendResult } from "@veolms/services";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import { AppError } from "../../lib/errors.ts";
import { decodeCursor, encodeCursor } from "../../lib/time-cursor.ts";
import {
  addContact,
  insertOutgoingMessages,
  markAnswered,
  sendOutcome,
  settleSend,
  type OutgoingMessageRecord,
} from "../whatsapp/index.ts";
import {
  templateRecord,
  type CampaignsService,
  type WhatsAppMarketingContext,
} from "../whatsapp-marketing/index.ts";
import {
  presentChat,
  presentMessage,
  replyUntil,
  UNCONFIRMED,
} from "./chats.presenter.ts";
import * as repository from "./chats.repository.ts";
import { clearWhatsAppNotices, signalWhatsAppStaff } from "./chats.signal.ts";

/** One send of the team's, not yet made. */
interface Draft {
  record: Pick<OutgoingMessageRecord, "kind" | "body" | "templateName">;
  /** `reference` comes back with Meta's statuses. */
  deliver: (reference: string) => Promise<WhatsAppSendResult>;
}

/** Meta not answering at all leaves it open whether the message went. */
function outcomeOf(result: WhatsAppSendResult) {
  const outcome = sendOutcome(result);
  return result.status === "failed" &&
    result.code === "UNAVAILABLE" &&
    result.metaCode === undefined
    ? { ...outcome, errorMessage: UNCONFIRMED }
    : outcome;
}

export function createChatsService({
  database,
  services,
  campaigns,
  numberInfo,
  logger,
}: {
  database: Kysely<Database>;
  services: Pick<AppServices, "whatsapp">;
  campaigns: Pick<CampaignsService, "prepareTemplate">;
  numberInfo: WhatsAppMarketingContext["numberInfo"];
  logger: FastifyBaseLogger;
}) {
  const changed = () => signalWhatsAppStaff(database, logger);
  async function required(id: string) {
    const row = await repository.findChat(database, id);
    if (!row) {
      throw new AppError(404, "NOT_FOUND", "That chat was not found.");
    }
    return row;
  }

  async function present(rows: repository.ChatRow[]): Promise<WhatsAppChat[]> {
    const phones = rows.map((row) => row.phone_no);
    const [students, last] = await Promise.all([
      repository.findStudents(database, phones),
      repository.findLastMessages(database, phones),
    ]);
    const byPhone = <T extends { phone_no: string | null }>(items: T[]) =>
      new Map(items.map((item) => [item.phone_no, item]));
    const student = byPhone(students);
    const message = byPhone(last);
    return rows.map((row) =>
      presentChat(row, student.get(row.phone_no), message.get(row.phone_no)),
    );
  }

  async function list(
    query: WhatsAppChatListQuery,
  ): Promise<WhatsAppChatListResponse> {
    const rows = await repository.listChats(database, {
      filter: query.filter,
      search: query.search,
      before: decodeCursor(query.cursor),
      limit: WHATSAPP_CHATS_PAGE_SIZE + 1,
    });
    const page = rows.slice(0, WHATSAPP_CHATS_PAGE_SIZE);
    const last = page.at(-1);
    return {
      chats: await present(page),
      nextCursor:
        rows.length > page.length && last
          ? encodeCursor(last.last_message_at!, last.id)
          : null,
    };
  }

  async function get(id: string) {
    const [chat] = await present([await required(id)]);
    return { chat: chat! };
  }

  /** The chat with a number, made if there is none. Sends nothing. */
  async function start(phoneNo: string) {
    const own = (await numberInfo())?.displayPhoneNumber?.replace(/\D/gu, "");
    if (own === phoneNo.slice(1)) {
      throw new AppError(
        409,
        "WHATSAPP_OWN_NUMBER",
        "This is our own WhatsApp number.",
      );
    }
    await addContact(database, phoneNo);
    const row = await repository.findChatByNumber(database, phoneNo);
    const [chat] = await present([row]);
    return { chat: chat! };
  }

  async function summary(): Promise<WhatsAppChatSummary> {
    return { unreadChats: await repository.countUnreadChats(database) };
  }

  async function messages(
    id: string,
    cursor: string | undefined,
  ): Promise<WhatsAppChatMessagesResponse> {
    const chat = await required(id);
    const rows = await repository.listMessages(
      database,
      chat.phone_no,
      decodeCursor(cursor),
      WHATSAPP_CHAT_MESSAGES_PAGE_SIZE + 1,
    );
    const page = rows.slice(0, WHATSAPP_CHAT_MESSAGES_PAGE_SIZE);
    const last = page.at(-1);
    return {
      messages: page.map(presentMessage),
      nextCursor:
        rows.length > page.length && last
          ? encodeCursor(last.created_at, last.id)
          : null,
    };
  }

  /**
   * Read by the team, or put back among the unread. Reading also shows them
   * our blue ticks, without making the reader wait for Meta.
   */
  async function setRead(chat: repository.ChatRow, unread: boolean) {
    if (!(await repository.setUnread(database, chat.id, unread))) return;
    if (!unread) await clearWhatsAppNotices(database, chat.id);
    await changed();
    if (unread) return;
    void (async () => {
      const id = await repository.findNewestIncomingWaId(
        database,
        chat.phone_no,
      );
      if (id && !(await services.whatsapp.markRead(id))) {
        logger.warn("Could not mark a WhatsApp chat as read");
      }
    })().catch((error: unknown) => {
      logger.warn({ err: error }, "Could not mark a WhatsApp chat as read");
    });
  }

  async function read(id: string, unread: boolean) {
    await setRead(await required(id), unread);
    return await get(id);
  }

  /** The message already stored under this id, if it is this chat's. */
  async function existing(chat: repository.ChatRow, clientId: string) {
    const row = await repository.findMessageByClientId(database, clientId);
    if (!row) return null;
    if (row.phone_no !== chat.phone_no) {
      throw new AppError(
        409,
        "WHATSAPP_CLIENT_ID_USED",
        "That message id belongs to another chat.",
      );
    }
    return { message: presentMessage(row) };
  }

  /**
   * Sends once per `clientId`: the row is stored `pending` first, so a
   * repeat, on this server or another, finds it instead of sending again.
   */
  async function once(
    chat: repository.ChatRow,
    userId: string,
    clientId: string,
    draft: () => Promise<Draft>,
  ) {
    const sent = await existing(chat, clientId);
    if (sent) return sent;
    const { record, deliver } = await draft();
    const [rowId] = await insertOutgoingMessages(database, [
      {
        ...record,
        phoneNo: chat.phone_no,
        purpose: "chat",
        waMessageId: null,
        status: "pending",
        sentBy: userId,
        clientId,
      },
    ]);
    if (rowId) {
      // What they write while it is on its way still needs an answer.
      const writtenAt = new Date();
      const result = await deliver(rowId);
      await settleSend(database, rowId, outcomeOf(result));
      if (result.status !== "failed") {
        await markAnswered(database, [
          { phoneNo: chat.phone_no, at: writtenAt },
        ]);
        await setRead(chat, false);
      }
      await changed();
    }
    return (await existing(chat, clientId))!;
  }

  async function send(
    id: string,
    userId: string,
    { clientId, text }: SendWhatsAppChatMessageRequest,
  ) {
    const chat = await required(id);
    return await once(chat, userId, clientId, async () => {
      const wrote = chat.last_incoming_at;
      if (!wrote || replyUntil(wrote) <= new Date()) {
        throw new AppError(
          409,
          "WHATSAPP_WINDOW_CLOSED",
          wrote
            ? "They last wrote more than 24 hours ago. Send a template instead."
            : "They haven't written to us yet. Send a template instead.",
        );
      }
      return {
        record: { kind: "service", body: text },
        deliver: (reference) =>
          services.whatsapp.sendText(chat.phone_no, text, { reference }),
      };
    });
  }

  async function sendTemplate(
    id: string,
    userId: string,
    { clientId, templateId, values }: SendWhatsAppChatTemplateRequest,
  ) {
    const chat = await required(id);
    return await once(chat, userId, clientId, async () => {
      const { template, message, words } = await campaigns.prepareTemplate(
        templateId,
        { phoneNo: chat.phone_no, values },
      );
      return {
        record: templateRecord(
          template,
          { phone_no: chat.phone_no, user_id: null },
          "chat",
          words,
        ),
        deliver: (reference) =>
          services.whatsapp.sendTemplate(chat.phone_no, message, {
            reference,
          }),
      };
    });
  }

  return { list, start, get, summary, messages, read, send, sendTemplate };
}

export type ChatsService = ReturnType<typeof createChatsService>;
