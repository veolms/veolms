import type { WhatsAppChat, WhatsAppChatMessageType } from "@veolms/contracts";

import { shownNumber } from "../../marketing/whatsapp/templates/shownNumber";
import { plainPreview } from "../chatFormat";

/** Who it is: a name, or only the number until one is known. */
export function personOf(chat: WhatsAppChat) {
  const unnamed = chat.name === chat.phoneNo;
  return { unnamed, title: unnamed ? shownNumber(chat.phoneNo) : chat.name };
}

/** What a message that is not words is called. */
export const TYPE_LABELS: Record<WhatsAppChatMessageType, string> = {
  text: "Message",
  button: "Reply",
  template: "Template",
  image: "Photo",
  video: "Video",
  audio: "Voice message",
  document: "Document",
  sticker: "Sticker",
  location: "Location",
  contacts: "Contact",
  unsupported: "Unsupported message",
};

/** The chat list's second line. */
export function previewOf(
  message: NonNullable<WhatsAppChat["lastMessage"]>,
): string {
  const { type, text, fileName, templateName } = message;
  if (type === "document") return fileName || TYPE_LABELS.document;
  if (type === "template" && !text) return templateName || TYPE_LABELS.template;
  if (type === "location" || type === "contacts") return TYPE_LABELS[type];
  return text ? plainPreview(text) : TYPE_LABELS[type];
}

/** "2 h 10 min", "40 min". */
export function timeLeft(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}
