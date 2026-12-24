import {
  WHATSAPP_REPLY_WINDOW_HOURS,
  type WhatsAppChat,
  type WhatsAppChatMessage,
  type WhatsAppChatMessageStatus,
} from "@veolms/contracts";

import { displayAvatarUrl } from "../avatars/index.ts";
import type { ChatRow, MessageRow, StudentRow } from "./chats.repository.ts";

/** Past this, a send we never heard the end of is shown as failed. */
const PENDING_FOR_MS = 2 * 60_000;
export const UNCONFIRMED = "Couldn't confirm it was sent.";

/** Until when we may write freely to someone who last wrote then. */
export const replyUntil = (lastIncomingAt: Date) =>
  new Date(
    lastIncomingAt.getTime() + WHATSAPP_REPLY_WINDOW_HOURS * 60 * 60_000,
  );

function status(row: MessageRow): WhatsAppChatMessageStatus {
  if (row.direction === "incoming") return "received";
  if (row.status === "pending") {
    return Date.now() - row.created_at.getTime() > PENDING_FOR_MS
      ? "failed"
      : "pending";
  }
  return row.status === "accepted" ? "sent" : row.status;
}

export function presentMessage(row: MessageRow): WhatsAppChatMessage {
  const shown = status(row);
  return {
    id: row.id,
    direction: row.direction,
    type: row.message_type,
    text: row.body,
    fileName: row.media?.fileName ?? null,
    templateName: row.template_name,
    status: shown,
    error:
      shown !== "failed"
        ? null
        : row.status === "pending"
          ? UNCONFIRMED
          : (row.error_message ?? "Not delivered."),
    sentBy: row.sender_id
      ? {
          id: row.sender_id,
          name: row.sender_name!,
          avatarUrl: displayAvatarUrl(row.sender_avatar),
        }
      : null,
    clientId: row.client_id,
    at: row.created_at.toISOString(),
  };
}

export function presentChat(
  row: ChatRow,
  student: StudentRow | undefined,
  last: MessageRow | undefined,
): WhatsAppChat {
  const message = last && presentMessage(last);
  return {
    id: row.id,
    name: student?.display_name || row.profile_name || row.phone_no,
    phoneNo: row.phone_no,
    profileName: row.profile_name,
    student: student
      ? {
          id: student.id,
          name: student.display_name,
          username: student.username,
          avatarUrl: displayAvatarUrl(student.avatar_data_url),
        }
      : null,
    lastMessage: message
      ? {
          id: message.id,
          direction: message.direction,
          type: message.type,
          text: message.text,
          fileName: message.fileName,
          templateName: message.templateName,
          status: message.status,
          at: message.at,
        }
      : null,
    unreadCount: row.unread_count,
    replyUntil: row.last_incoming_at
      ? replyUntil(row.last_incoming_at).toISOString()
      : null,
    stoppedOffers: row.stopped,
  };
}
