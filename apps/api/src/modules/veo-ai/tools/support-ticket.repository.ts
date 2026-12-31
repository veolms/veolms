import type { DatabaseExecutor } from "@veolms/database";

/** A ticket as an action needs it. Our own route marks it read for the whole
 * team when it is opened, which an AI app's question must not do. */
export async function supportTicketNow(
  database: DatabaseExecutor,
  ticketId: string,
) {
  const [ticket, messages] = await Promise.all([
    database
      .selectFrom("support_tickets as ticket")
      .leftJoin("users as learner", "learner.id", "ticket.user_id")
      .leftJoin("users as assignee", "assignee.id", "ticket.assignee_id")
      .select([
        "ticket.number",
        "ticket.kind",
        "ticket.category",
        "ticket.status",
        "ticket.priority",
        "ticket.last_message_at",
        "ticket.created_at",
        "ticket.assignee_id",
        "assignee.display_name as assignee_name",
        "learner.display_name as learner_name",
        "learner.username as learner_username",
      ])
      .where("ticket.id", "=", ticketId)
      .executeTakeFirst(),
    database
      .selectFrom("support_messages as message")
      .leftJoin("users as author", "author.id", "message.author_id")
      .select([
        "message.id",
        "message.author_id",
        "message.author_role",
        "author.display_name as author_name",
        "message.internal",
        "message.content",
        "message.pinned",
        "message.created_at",
      ])
      .where("message.ticket_id", "=", ticketId)
      .where("message.deleted_at", "is", null)
      .orderBy("message.created_at")
      .orderBy("message.id")
      .execute(),
  ]);
  return ticket ? { ...ticket, messages } : null;
}
export type SupportTicketNow = NonNullable<
  Awaited<ReturnType<typeof supportTicketNow>>
>;
