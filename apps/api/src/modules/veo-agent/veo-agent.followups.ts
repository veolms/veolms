import type { ChatMessage, SupportTicketListResponse } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import type { SupportService } from "../support/support.service.ts";
import { resultOf, type TicketTarget } from "./veo-agent.cards.ts";
import { plainWords } from "./veo-agent.replies.ts";
import * as repo from "./veo-agent.repository.ts";

/**
 * Words about a ticket that is already there, told without any AI: a reply
 * to a message about it, its number, or "still not fixed" and nothing more.
 */

const DAY_MS = 86_400_000;
/** A ticket resolved longer ago than this is not guessed at. */
const RECENT_DAYS = 30;
/** Tickets offered when more than one may be meant. */
const OFFERED = 3;
/** Tickets the AI is shown beside a message. */
const OPEN_SHOWN = 5;
const RESOLVED_SHOWN = 2;

const STILL = new Set([
  ...["still not fixed", "still not working", "still not solved", "still same"],
  ...["still not resolved", "still broken", "still the same", "same problem"],
  ...[
    "still not done",
    "not fixed",
    "not fixed yet",
    "not solved",
    "same issue",
  ],
  ...[
    "it is still not working",
    "it s still not working",
    "problem still there",
  ],
  ...["still the same problem", "still same problem", "still having the issue"],
  ...[
    "still facing the issue",
    "still facing the same issue",
    "still an issue",
  ],
  ...["abhi bhi nahi hua", "abhi tak nahi hua", "abhi bhi same problem hai"],
  ...["abhi bhi problem hai", "abhi bhi same hai", "abhi bhi nahi chal raha"],
  ...["thik nahi hua", "theek nahi hua", "abhi bhi thik nahi hua"],
  ...[
    "अभी भी नहीं हुआ",
    "अभी तक नहीं हुआ",
    "ठीक नहीं हुआ",
    "अभी भी वही समस्या है",
  ],
]);

/** The words say that something is not solved, not what it is. */
export const saysStill = (text: string) => STILL.has(plainWords(text));

type OwnTicket = SupportTicketListResponse["tickets"][number];

export const targetOf = (ticket: OwnTicket): TicketTarget => ({
  id: ticket.id,
  number: ticket.number,
  title: ticket.title,
  kind: ticket.kind,
  category: ticket.category,
  reopens: ticket.kind === "problem" && ticket.status === "resolved",
});

export type FollowUp =
  | { type: "ticket"; target: TicketTarget }
  /** Any of these may be meant. */
  | { type: "several"; targets: TicketTarget[] }
  /** A reply to a team member who wrote about no ticket. */
  | { type: "team_message"; senderId: string; quote: string; seq: number };

export function createFollowUps({
  database,
  support,
  now,
}: {
  database: Kysely<Database>;
  support: Pick<SupportService, "listMine">;
  now: () => Date;
}) {
  /** What a reply to one of the agent's messages is about. */
  async function repliedTo(
    message: ChatMessage,
    tickets: readonly OwnTicket[],
    readMessage: (seq: number) => Promise<ChatMessage | null>,
  ): Promise<FollowUp | null> {
    const seq = message.replyTo?.seq;
    if (seq === undefined) return null;
    const sent = await repo.findTeamMessage(database, message.roomId, seq);
    const card = sent
      ? null
      : await repo.findProposalByMessage(database, message.roomId, seq);
    const result = card?.state === "confirmed" ? resultOf(card.result) : null;
    const ticketId =
      sent?.ticket_id ?? (result?.kind === "ticket" ? result.id : null);
    const ticket = tickets.find((one) => one.id === ticketId);
    if (ticket) {
      return {
        type: "ticket",
        target: {
          ...targetOf(ticket),
          ...(sent?.sender_id ? { tell: sent.sender_id } : {}),
        },
      };
    }
    if (!sent?.sender_id) return null;
    const original = await readMessage(seq);
    return {
      type: "team_message",
      senderId: sent.sender_id,
      quote: original?.body ?? "",
      seq,
    };
  }

  /** The tickets "still not fixed" may be about, likeliest first. */
  async function unsolved(roomId: string, tickets: readonly OwnTicket[]) {
    const problems = tickets.filter((one) => one.kind === "problem");
    const inChat = await repo.ticketsInChat(
      database,
      roomId,
      new Date(now().getTime() - DAY_MS),
    );
    const talkedAbout = problems.filter((one) => inChat.has(one.id));
    if (talkedAbout.length > 0) return talkedAbout;
    const since = now().getTime() - RECENT_DAYS * DAY_MS;
    return problems.filter(
      (one) =>
        one.status !== "resolved" || Date.parse(one.lastMessageAt) > since,
    );
  }

  return {
    /** Their problems a new message may be about: open, or just resolved. */
    async candidates(userId: string): Promise<TicketTarget[]> {
      const { tickets } = await support.listMine(userId);
      const since = now().getTime() - RECENT_DAYS * DAY_MS;
      const problems = tickets.filter((one) => one.kind === "problem");
      return [
        ...problems
          .filter((one) => one.status !== "resolved")
          .slice(0, OPEN_SHOWN),
        ...problems
          .filter(
            (one) =>
              one.status === "resolved" &&
              Date.parse(one.lastMessageAt) > since,
          )
          .slice(0, RESOLVED_SHOWN),
      ].map(targetOf);
    },

    /** Null: the words are read as they are. Only the person's own tickets. */
    async find(input: {
      userId: string;
      message: ChatMessage;
      words: string;
      /** They answer a question about something else. */
      answering: boolean;
      readMessage: (seq: number) => Promise<ChatMessage | null>;
    }): Promise<FollowUp | null> {
      const { message, words } = input;
      const number = /(?:^|\s)#(\d{1,9})\b/.exec(words)?.[1];
      const still = saysStill(words);
      if (!message.replyTo && (input.answering || (!number && !still))) {
        return null;
      }
      const { tickets } = await support.listMine(input.userId);
      const replied = await repliedTo(message, tickets, input.readMessage);
      if (replied || input.answering) return replied;
      if (number) {
        const ticket = tickets.find((one) => one.number === Number(number));
        if (ticket) return { type: "ticket", target: targetOf(ticket) };
      }
      if (!still) return null;
      const targets = (await unsolved(message.roomId, tickets))
        .slice(0, OFFERED)
        .map(targetOf);
      if (targets.length > 1) return { type: "several", targets };
      return targets[0] ? { type: "ticket", target: targets[0] } : null;
    },
  };
}
