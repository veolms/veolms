/**
 * What people's messages do to the team's inbox, inside the transaction that
 * stores them.
 */
import type { Database } from "@veolms/database";
import { WHATSAPP_OPT_OUT_PAYLOAD } from "@veolms/services";
import type { Transaction } from "kysely";

import { touchContacts } from "../whatsapp/whatsapp.repository.ts";
import {
  isOptInText,
  isOptOutText,
  saidWords,
  type WebhookIncomingMessage,
} from "../whatsapp/whatsapp.webhook-payload.ts";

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
  await touchContacts(
    transaction,
    messages.map((message) => ({
      phoneNo: message.phoneNo,
      profileName: message.profileName,
      incomingAt: message.at,
      messageAt: message.type === "reaction" ? null : message.at,
      unread: needsReading(message) ? 1 : 0,
    })),
  );
}
