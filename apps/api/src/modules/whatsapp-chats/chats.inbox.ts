/**
 * What people's messages do to the team's inbox, inside the transaction that
 * stores them.
 */
import type { Database } from "@veolms/database";
import { WHATSAPP_OPT_OUT_PAYLOAD } from "@veolms/services";
import type { Transaction } from "kysely";

import { createOutboxService } from "../../events/outbox.service.ts";
import { listPlatformPermissionHolders } from "../authorization/index.ts";
import { touchContacts } from "../whatsapp/whatsapp.repository.ts";
import {
  isOptInText,
  isOptOutText,
  saidWords,
  type WebhookIncomingMessage,
} from "../whatsapp/whatsapp.webhook-payload.ts";
import { findStudents } from "./chats.repository.ts";
import { WHATSAPP_PERMISSION } from "./chats.signal.ts";

const outbox = createOutboxService();

/** How a message that is not words reads in a notification. */
const LABELS: Record<string, string> = {
  image: "Photo",
  video: "Video",
  audio: "Voice message",
  document: "Document",
  sticker: "Sticker",
  location: "Location",
  contacts: "Contact",
};

const preview = ({ type, body }: IncomingMessage) => {
  const words = type === "location" || type === "contacts" ? null : body;
  const text = words?.replace(/\s+/gu, " ").trim() || LABELS[type];
  return (text ?? "New message").slice(0, 120);
};

export type IncomingMessage = WebhookIncomingMessage & {
  profileName: string | null;
};

/** A tapped quick reply or a STOP needs no answer: it raises nothing. */
const needsReading = (message: IncomingMessage) =>
  message.type !== "reaction" &&
  message.type !== "button" &&
  message.buttonPayload !== WHATSAPP_OPT_OUT_PAYLOAD &&
  !isOptOutText(saidWords(message)) &&
  !isOptInText(saidWords(message));

export async function receiveInbox(
  transaction: Transaction<Database>,
  messages: readonly IncomingMessage[],
): Promise<void> {
  const unread = await touchContacts(
    transaction,
    messages.map((message) => ({
      phoneNo: message.phoneNo,
      profileName: message.profileName,
      incomingAt: message.at,
      messageAt: message.type === "reaction" ? null : message.at,
      unread: needsReading(message) ? 1 : 0,
    })),
  );
  await notify(transaction, unread, messages);
}

/** Once per chat that turns unread: a burst of messages says it once. */
async function notify(
  transaction: Transaction<Database>,
  chats: readonly { id: string; phoneNo: string }[],
  messages: readonly IncomingMessage[],
): Promise<void> {
  if (!chats.length) return;
  const recipientUserIds = await listPlatformPermissionHolders(
    transaction,
    WHATSAPP_PERMISSION,
    200,
  );
  if (!recipientUserIds.length) return;
  const students = new Map(
    (
      await findStudents(
        transaction,
        chats.map((chat) => chat.phoneNo),
      )
    ).map((student) => [student.phone_no, student.display_name]),
  );
  for (const chat of chats) {
    const newest = messages
      .filter((m) => m.phoneNo === chat.phoneNo && needsReading(m))
      .reduce((a, b) => (b.at >= a.at ? b : a));
    await outbox.publish(transaction, {
      type: "whatsapp.message_received",
      version: 1,
      dedupeKey: `whatsapp.message_received:${newest.waMessageId}`,
      occurredAt: new Date(),
      payload: {
        recipientUserIds,
        chatId: chat.id,
        name: (
          students.get(chat.phoneNo) ||
          newest.profileName ||
          chat.phoneNo
        ).slice(0, 255),
        preview: preview(newest),
      },
    });
  }
}
