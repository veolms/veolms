/**
 * The team's WhatsApp inbox: one chat per number, listed once something was
 * said in it. A verification code (`kind = 'otp'`) is never read here.
 */
import type { WhatsAppChatFilter } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

import { containsPattern } from "../../lib/like-pattern.ts";
import { exactCursorTimestamp } from "../../lib/keyset.ts";
import { phoneMarkerOf, STOPPED } from "../whatsapp/whatsapp-optout-markers.ts";

interface Place {
  at: Date;
  id: string;
}

/** `k`, because that is what `STOPPED` reads. */
const contacts = (database: DatabaseExecutor) =>
  database.selectFrom("whatsapp_contacts as k");

const chatRows = (database: DatabaseExecutor) =>
  contacts(database)
    .leftJoin("whatsapp_optout_markers as w", (join) =>
      join.on("w.phone_hash", "=", phoneMarkerOf(sql.ref("k.phone_no"))),
    )
    .select([
      "k.id",
      "k.phone_no",
      "k.profile_name",
      "k.last_incoming_at",
      "k.last_message_at",
      "k.unread_count",
      STOPPED.as("stopped"),
    ]);

export type ChatRow = Awaited<ReturnType<typeof listChats>>[number];

export async function listChats(
  database: DatabaseExecutor,
  options: {
    filter: WhatsAppChatFilter;
    search?: string | undefined;
    before: Place | null;
    limit: number;
  },
) {
  let query = chatRows(database).where("k.last_message_at", "is not", null);
  if (options.filter === "unread") {
    query = query.where("k.unread_count", ">", 0);
  }
  if (options.filter === "unanswered") {
    query = query.where("k.needs_reply", "=", true);
  }
  const term = options.search?.replace(/^@/u, "");
  if (term) {
    const words = containsPattern(term);
    const digits = /^[+\d\s()-]+$/u.test(term) ? term.replace(/\D/gu, "") : "";
    query = query.where(sql<boolean>`(
      k.profile_name ilike ${words}
      or ${digits ? sql`k.phone_no like ${`%${digits}%`}` : sql`false`}
      or exists (
        select 1 from users u
        where u.phone_no = k.phone_no and u.phone_verified_at is not null
          and u.is_deleted = false
          and (u.display_name ilike ${words} or u.username ilike ${words})
      )
    )`);
  }
  if (options.before) {
    query = query.where(
      sql<boolean>`(k.last_message_at, k.id) < (${options.before.at}, ${options.before.id}::uuid)`,
    );
  }
  return await query
    .orderBy("k.last_message_at", "desc")
    .orderBy("k.id", "desc")
    .limit(options.limit)
    .execute();
}

/** Listed or not: a chat just started is open before it has a message. */
export function findChat(database: DatabaseExecutor, id: string) {
  return chatRows(database).where("k.id", "=", id).executeTakeFirst();
}

export function findChatByNumber(database: DatabaseExecutor, phoneNo: string) {
  return chatRows(database)
    .where("k.phone_no", "=", phoneNo)
    .executeTakeFirstOrThrow();
}

export async function countUnreadChats(
  database: DatabaseExecutor,
): Promise<number> {
  const row = await contacts(database)
    .where("k.last_message_at", "is not", null)
    .where("k.unread_count", ">", 0)
    .select((eb) => eb.fn.countAll<string>().as("total"))
    .executeTakeFirstOrThrow();
  return Number(row.total);
}

/** The accounts that verified these numbers. */
export async function findStudents(
  database: DatabaseExecutor,
  phones: readonly string[],
) {
  if (!phones.length) return [];
  return await database
    .selectFrom("users")
    .select(["id", "phone_no", "display_name", "username", "avatar_data_url"])
    .where("phone_no", "in", [...phones])
    .where("phone_verified_at", "is not", null)
    .where("is_deleted", "=", false)
    .execute();
}

export type StudentRow = Awaited<ReturnType<typeof findStudents>>[number];

const messages = (database: DatabaseExecutor) =>
  database
    .selectFrom("whatsapp_messages as m")
    .leftJoin("users as s", "s.id", "m.sent_by")
    .select([
      "m.id",
      "m.phone_no",
      "m.direction",
      "m.message_type",
      "m.body",
      "m.media",
      "m.template_name",
      "m.status",
      "m.error_message",
      "m.client_id",
      "m.created_at",
      "s.id as sender_id",
      "s.display_name as sender_name",
      "s.avatar_data_url as sender_avatar",
    ])
    .where("m.kind", "<>", "otp");

export type MessageRow = Awaited<ReturnType<typeof listMessages>>[number];

export async function listMessages(
  database: DatabaseExecutor,
  phoneNo: string,
  before: Place | null,
  limit: number,
) {
  let query = messages(database).where("m.phone_no", "=", phoneNo);
  if (before) {
    const at = exactCursorTimestamp(
      ["whatsapp_messages"],
      "created_at",
      before.id,
      before.at,
    );
    query = query.where(
      sql<boolean>`(m.created_at, m.id) < (${at}, ${before.id}::uuid)`,
    );
  }
  return await query
    .orderBy("m.created_at", "desc")
    .orderBy("m.id", "desc")
    .limit(limit)
    .execute();
}

/** The newest message of each of these chats. */
export async function findLastMessages(
  database: DatabaseExecutor,
  phones: readonly string[],
) {
  if (!phones.length) return [];
  return await messages(database)
    .where(
      sql<boolean>`m.id in (
        select (
          select x.id from whatsapp_messages x
          where x.phone_no = p.phone_no and x.kind <> 'otp'
          order by x.created_at desc, x.id desc
          limit 1
        )
        from unnest(${sql.val(phones)}::text[]) as p(phone_no)
      )`,
    )
    .execute();
}

/** True when the chat was not already so. */
export async function setUnread(
  database: DatabaseExecutor,
  id: string,
  unread: boolean,
): Promise<boolean> {
  const result = await database
    .updateTable("whatsapp_contacts")
    .set({ unread_count: unread ? 1 : 0, updated_at: new Date() })
    .where("id", "=", id)
    .where("unread_count", unread ? "=" : ">", 0)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

export async function isChatUnread(
  database: DatabaseExecutor,
  id: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("whatsapp_contacts")
    .select("unread_count")
    .where("id", "=", id)
    .executeTakeFirst();
  return (row?.unread_count ?? 0) > 0;
}

/** Meta's id of their newest message, to show it read. */
export async function findNewestIncomingWaId(
  database: DatabaseExecutor,
  phoneNo: string,
): Promise<string | null> {
  const row = await database
    .selectFrom("whatsapp_messages")
    .select("wa_message_id")
    .where("phone_no", "=", phoneNo)
    .where("kind", "<>", "otp")
    .where("direction", "=", "incoming")
    .orderBy("created_at", "desc")
    .limit(1)
    .executeTakeFirst();
  return row?.wa_message_id ?? null;
}

export function findMessageByClientId(
  database: DatabaseExecutor,
  clientId: string,
) {
  return messages(database)
    .where("m.client_id", "=", clientId)
    .executeTakeFirst();
}
