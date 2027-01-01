import type {
  SupportTicketCategory,
  SupportTicketKind,
} from "@veolms/contracts";

/** What a team member writes to a learner, sent as the agent. */
export const teamMessageText = (
  name: string | null,
  brand: string,
  text: string,
) => `Message from ${name}, ${brand} team:\n\n${text}`;

/** What the agent writes when a ticket is finished. */
export function ticketFinishedText(
  ticket: {
    kind: SupportTicketKind;
    category: SupportTicketCategory;
    number: number;
    title: string;
  },
  displayName: string | null,
  link: string,
): string {
  const first = displayName?.trim().split(/\s+/u)[0];
  const hi = first ? `Hi ${first}` : "Hi";
  if (ticket.kind === "problem") {
    return `${hi}, your support ticket #${ticket.number} "${ticket.title}" is resolved. Could you please check it? If something is still not right, reply on the ticket and it opens again: ${link}`;
  }
  const what = ticket.category === "idea" ? "idea" : "feedback";
  return `${hi}, good news: your ${what} "${ticket.title}" is now planned. Thank you for sharing it: ${link}`;
}
