import { createHash } from "node:crypto";

import { VEO_AGENT_USER_ID, type Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import { config } from "../../config.ts";
import type { ChatAssistantBridge } from "../chat/index.ts";
import type { FinishedTicket } from "../support/support-staff.service.ts";
import { ticketFinishedText } from "./veo-agent.notify-text.ts";
import * as repo from "./veo-agent.repository.ts";

/** The same ticket finished at the same moment is one chat message. */
function clientId(ticket: FinishedTicket) {
  const hex = createHash("sha1")
    .update(`ticket-finished-${ticket.id}-${ticket.finishedAt.getTime()}`)
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The agent writes to people about their own tickets, unasked. */
export function createVeoAgentNotifier({
  database,
  chat,
  logger,
}: {
  database: Kysely<Database>;
  chat: Pick<ChatAssistantBridge, "openConversation" | "send">;
  logger: FastifyBaseLogger;
}) {
  return {
    /**
     * Tells the sender, in their chat with the agent, that their ticket is
     * done. Best effort: the change is already saved, so a failure is logged
     * and nothing more. Answers whether the message went out.
     */
    async ticketFinished(ticket: FinishedTicket): Promise<boolean> {
      try {
        if (!config.VEO_AGENT_ENABLED) return false;
        // Feedback sent with "don't contact me" gets no message.
        if (ticket.kind === "feedback" && !ticket.contactAllowed) return false;
        const sender = await database
          .selectFrom("users")
          .select("display_name")
          .where("id", "=", ticket.userId)
          .where("is_deleted", "=", false)
          .executeTakeFirst();
        if (!sender) return false;
        const { roomId } = await chat.openConversation(
          ticket.userId,
          VEO_AGENT_USER_ID,
        );
        await repo.insertConversation(database, {
          roomId,
          userId: ticket.userId,
        });
        const sent = await chat.send(VEO_AGENT_USER_ID, roomId, {
          clientId: clientId(ticket),
          body: ticketFinishedText(
            ticket,
            sender.display_name,
            `${new URL(config.WEB_URL).origin}/support/${ticket.id}`,
          ),
        });
        // A reply to it goes to the ticket.
        await repo.insertTeamMessage(database, {
          roomId,
          seq: sent.message.seq,
          ticketId: ticket.id,
          senderId: null,
        });
        return true;
      } catch (error) {
        logger.warn(
          { err: error, ticketId: ticket.id },
          "veo-agent could not tell the sender their ticket is done",
        );
        return false;
      }
    },
  };
}
