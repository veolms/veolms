import type { ChatMessage } from "@veolms/contracts";
import { VEO_AGENT_USER_ID } from "@veolms/database";

import type { TicketTarget } from "./veo-agent.cards.ts";
import { redact } from "./veo-agent.redact.ts";

/**
 * What Jev reads beside a message: a little of the chat before it and the
 * person's own tickets, without personal details and cut short.
 */

const DAY_MS = 86_400_000;
/** Messages looked back over, how many of them are read, and how much of each. */
export const LOOK_BACK = 15;
const RECENT_MESSAGES = 6;
const MESSAGE_CHARS = 300;
const TITLE_CHARS = 100;
/** A long message or a pasted log: its beginning and its end say what it is. */
const TEXT_CHARS = 3_000;

/** The beginning and the end of a long text. The whole stays on the ticket. */
export function shorten(text: string, most = TEXT_CHARS): string {
  if (text.length <= most) return text;
  const start = Math.ceil((most * 2) / 3);
  return `${text.slice(0, start)}\n[...]\n${text.slice(start - most)}`;
}

/** The agent's "I couldn't attach marks.pdf": files are not named to the AI. */
const withoutFileNames = (body: string) =>
  body.replace(/^I couldn't attach .*$/gm, "");

const oneLine = (text: string, most: number) =>
  shorten(redact(text).replace(/\s+/g, " ").trim(), most).replace(/\n/g, " ");

/** The last messages of this chat before these words, oldest first. */
export function recentMessages(
  messages: readonly ChatMessage[],
  options: { before: number; without: readonly number[]; now: Date },
): string[] {
  return messages
    .filter(
      (one) =>
        one.seq < options.before &&
        !one.deleted &&
        !options.without.includes(one.seq) &&
        options.now.getTime() - Date.parse(one.createdAt) <= DAY_MS,
    )
    .map((one) => ({
      who: one.sender?.id === VEO_AGENT_USER_ID ? "Agent" : "Person",
      said: oneLine(
        [
          withoutFileNames(one.body),
          ...one.attachments.map((file) => file.transcript),
        ]
          .filter(Boolean)
          .join(" "),
        MESSAGE_CHARS,
      ),
    }))
    .filter((one) => one.said)
    .slice(-RECENT_MESSAGES)
    .map((one) => `${one.who}: ${one.said}`);
}

/** How Jev reads one of the person's tickets. */
export const ticketLine = (ticket: TicketTarget) =>
  // Quoted: the title is the learner's words, and must not end the quote.
  `Their earlier request about "${oneLine(ticket.title, TITLE_CHARS).replace(/["“”]/g, "'")}" (${ticket.category}, ${ticket.reopens ? "marked as solved" : "still open"}).`;
