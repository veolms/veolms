import {
  WHATSAPP_CHAT_MESSAGES_PAGE_SIZE,
  WHATSAPP_CHATS_PAGE_SIZE,
  type WhatsAppChat,
  type WhatsAppChatListQuery,
  type WhatsAppChatListResponse,
  type WhatsAppChatMessagesResponse,
  type WhatsAppChatSummary,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { AppError } from "../../lib/errors.ts";
import { decodeCursor, encodeCursor } from "../../lib/time-cursor.ts";
import { presentChat, presentMessage } from "./chats.presenter.ts";
import * as repository from "./chats.repository.ts";

export function createChatsService({
  database,
}: {
  database: Kysely<Database>;
}) {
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

  return { list, get, summary, messages };
}

export type ChatsService = ReturnType<typeof createChatsService>;
