import {
  VEO_AGENT_LIMITS,
  type SupportTicketCategory,
  type SupportTicketKind,
  type TaskCategory,
  type TaskPerson,
  type TaskPriority,
  type VeoAgentCard,
  type VeoAgentDuplicate,
  type VeoAgentQuestion,
  type VeoAgentResult,
} from "@veolms/contracts";
import type { Selectable } from "kysely";
import type { VeoAgentProposalTable } from "@veolms/database";

import type { Intent, Understanding } from "./veo-agent.decisions.ts";
import type { FromPage } from "./veo-agent.pages.ts";
import { DROPPED } from "./veo-agent.repository.ts";
import type { Chosen } from "./veo-agent.tasks.ts";

/**
 * What a card keeps while it waits. The columns hold it as JSON; it is not
 * a contract, so it can change with the agent. `present` turns it into the
 * contract the page reads.
 */
export interface StoredTask {
  kind: "task";
  title: string;
  description: string;
  assignee: TaskPerson | null;
  category: TaskCategory;
  priority: TaskPriority;
  dueOn: string | null;
  unsure: Array<"category" | "priority" | "assignee" | "dueOn">;
  /** Nobody was named: it goes to whoever has this area. */
  auto?: { area: SupportTicketCategory; backup: boolean };
  /** What was settled about it, kept for when its words are edited. */
  chosen?: Chosen;
  /** Made of a report of what is wrong, not of an order. */
  report?: boolean;
  duplicate: VeoAgentDuplicate | null;
  /** Whether the chat message's own files come along (the first item). */
  withFiles: boolean;
  /** Files on the message (they come along when it is the first item). */
  attachmentCount: number;
  /** Other messages whose files come along (see `extraSeqsOf`). */
  extraSeqs?: number[];
  /** Before `extraSeqs`: the one other message. */
  voiceSeq?: number;
  /** The messages these words were written in. */
  wordSeqs?: number[];
}

/** A ticket of the person's that their words are added to. */
export interface TicketTarget {
  id: string;
  number: number;
  title: string;
  kind: SupportTicketKind;
  category: SupportTicketCategory;
  /** Shown before Confirm: it is resolved, and opens again. */
  reopens: boolean;
  /** The team member they reply to, who hears of it. */
  tell?: string;
}

export interface StoredTicket {
  kind: "ticket";
  ticketKind: SupportTicketKind;
  category: SupportTicketCategory;
  title: string;
  /** The AI wrote the title: the ticket gets this one, not its first line. */
  titleWritten?: boolean;
  /** Written by the AI, above the words themselves. */
  summary?: string;
  content: string;
  priority: TaskPriority;
  unsure: Array<"category" | "priority">;
  duplicate: VeoAgentDuplicate | null;
  attachmentCount: number;
  /** Other messages whose files come along (see `extraSeqsOf`). */
  extraSeqs?: number[];
  /** Before `extraSeqs`: the one other message. */
  voiceSeq?: number;
  /** The messages these words were written in. */
  wordSeqs?: number[];
  /** Where they were before they wrote. */
  page?: FromPage;
  /** Added to this ticket; absent when a new one is made. */
  target?: TicketTarget;
  /** What it is when it turns out to be about something else. */
  instead?: Pick<StoredTicket, "ticketKind" | "category" | "priority">;
  /** A new ticket that answers this team member's message. */
  tell?: string;
  /** That message, whose words are quoted in `content`. */
  quotedSeq?: number;
  /** Set after it is made: who took it and why (team members see it). */
  routing: { name: string; reason: string } | null;
}

export interface StoredMessage {
  kind: "message";
  to: TaskPerson;
  text: string;
  /** The learner's ticket it is about, and those to pick from. */
  ticketId?: string | null;
  tickets?: Array<{ id: string; number: number; title: string }>;
  /** The messages these words were written in. */
  wordSeqs?: number[];
}

/** What an unanswered question needs to carry on once it is answered. */
export interface StoredAsk {
  kind: "ask";
  awaiting:
    | "intent"
    | "assignee"
    | "assignee_name"
    | "due_date"
    | "details"
    | "ticket"
    | "help"
    | "recipient"
    | "recipient_name"
    | "message_text";
  /** Other messages whose files come along (see `extraSeqsOf`). */
  extraSeqs?: number[];
  /** Before `extraSeqs`: the one other message. */
  voiceSeq?: number;
  /** The messages these words were written in. */
  wordSeqs?: number[];
  /** Where they were before they wrote. */
  page?: FromPage;
  /** A message still being put together. */
  message?: { to: TaskPerson | null; text: string };
  /** The item's words (the message, or this bullet of it). */
  itemText: string;
  preamble: string;
  itemIndex: number;
  /** Null for a card that failed before the AI answered. */
  understanding: Understanding | null;
  /** Questions the person was asked about this request, this one included. */
  questionsAsked?: number;
  /** What was being made, on a card that failed while reading a reply. */
  answering?: Intent;
  /** What a reply had settled, on such a card: kept for "Try again". */
  retry?: {
    chosen?: Chosen | undefined;
    before?: Chosen | undefined;
    answer?: { awaiting: "assignee" | "due_date"; text: string } | undefined;
    reply?: { question: string; text: string } | undefined;
    content?: string | undefined;
    report?: boolean | undefined;
    toSupport?: boolean | undefined;
  };
  /** The help answer that was sent, for "Did this solve it?". */
  help?: { id: string; answered: string; solved?: boolean };
  /** Option id -> the ticket, for a "ticket" question. */
  tickets?: TicketTarget[];
  /** Option id -> the person, for an "assignee" question. */
  people: TaskPerson[];
  /** What they already said about a task: who, or when. */
  chosen?: Chosen;
}

export type StoredDraft = (
  StoredTask | StoredTicket | StoredMessage | StoredAsk
) & {
  /** Its place among the cards one message was split into. */
  group?: { number: number; of: number };
};

export type ProposalRow = Selectable<VeoAgentProposalTable>;

export interface StoredResult extends VeoAgentResult {
  /** For Undo. */
  ref: string;
}

const asRecord = (value: unknown) => value as Record<string, unknown> | null;

export const storedDraftOf = (row: ProposalRow): StoredDraft | null =>
  (row.draft as StoredDraft | null) ?? null;

/** The other messages whose files belong to this card. */
export const extraSeqsOf = (draft: StoredDraft): number[] =>
  draft.kind === "message"
    ? []
    : (draft.extraSeqs ?? (draft.voiceSeq ? [draft.voiceSeq] : []));

/** What the ticket says: the summary, if it fits, then all their own words. */
export function ticketContent(draft: StoredTicket): string {
  const full = `${draft.summary}\n\nFull message:\n\n${draft.content}`;
  return draft.summary && full.length <= VEO_AGENT_LIMITS.textMax
    ? full
    : draft.content;
}

/** Words added to a ticket: there is no ticket to take back. */
export const isAdded = (draft: StoredDraft | null) =>
  draft?.kind === "ticket" && draft.target !== undefined;

/** "Did this solve it?" is over: its message says so without a card. */
export const isHelpDone = (row: ProposalRow) => {
  const draft = storedDraftOf(row);
  return (
    row.state === "cancelled" && draft?.kind === "ask" && Boolean(draft.help)
  );
};

/**
 * A card about something only the team may do. Someone who is not (or no
 * longer) on the team never sees or acts on it.
 */
export function isTeamOnly(row: ProposalRow): boolean {
  const draft = storedDraftOf(row);
  if (!draft) return false;
  if (draft.kind !== "ask") return draft.kind !== "ticket";
  const question = row.question as VeoAgentQuestion | null;
  return (
    draft.understanding?.intent === "task" ||
    draft.understanding?.intent === "message" ||
    Boolean(question?.options.some((option) => option.id === "task"))
  );
}

/**
 * The card as its owner sees it. A learner's ticket shows no priority and
 * no routing: the team sorts those out.
 */
export function presentCard(
  row: ProposalRow,
  viewer: { isTeam: boolean; isSupport: boolean },
): VeoAgentCard {
  const draft = storedDraftOf(row);
  let shown: VeoAgentCard["draft"] = null;
  if (draft?.kind === "task") {
    shown = {
      kind: "task",
      title: draft.title,
      description: draft.description,
      assignee: draft.assignee,
      category: draft.category,
      priority: draft.priority,
      dueOn: draft.dueOn,
      attachmentCount: draft.attachmentCount,
      unsure: draft.unsure,
      ...(draft.auto
        ? {
            assignedAs: !draft.assignee
              ? ("nobody" as const)
              : draft.auto.backup
                ? ("backup" as const)
                : ("owner" as const),
          }
        : {}),
      duplicate: draft.duplicate,
    };
  } else if (draft?.kind === "message") {
    shown = {
      kind: "message",
      to: draft.to,
      text: draft.text,
      // A learner's tickets are for those who answer them, now too.
      ...(viewer.isSupport && draft.tickets?.length
        ? { tickets: draft.tickets, ticketId: draft.ticketId ?? null }
        : {}),
    };
  } else if (draft?.kind === "ticket") {
    shown = {
      kind: "ticket",
      ticketKind: draft.ticketKind,
      category: draft.category,
      title: draft.title,
      ...(draft.summary ? { summary: draft.summary } : {}),
      content: draft.content,
      attachmentCount: draft.attachmentCount,
      ...(draft.page && !draft.target ? { pageLabel: draft.page.label } : {}),
      unsure: draft.unsure.filter(
        (one) =>
          one !== "priority" ||
          (viewer.isTeam && draft.ticketKind === "problem"),
      ),
      duplicate: draft.duplicate,
      // Feedback has no priority.
      priority:
        viewer.isTeam && draft.ticketKind === "problem" && !draft.target
          ? draft.priority
          : null,
      routing: viewer.isTeam ? draft.routing : null,
      ...(draft.target
        ? {
            target: {
              number: draft.target.number,
              path: `/support/${draft.target.id}`,
              reopens: draft.target.reopens,
            },
          }
        : {}),
    };
  }
  const question = row.question as VeoAgentQuestion | null;
  const result = row.result as StoredResult | null;
  const confirmedAt = row.confirmed_at;
  return {
    id: row.id,
    roomId: row.room_id,
    sourceSeq: Number(row.source_seq),
    messageSeq: row.message_seq === null ? null : Number(row.message_seq),
    kind: row.kind,
    state: row.state,
    draft: shown,
    question: row.state === "needs_input" ? question : null,
    result: result
      ? {
          kind: result.kind,
          id: result.id,
          number: result.number,
          title: result.title,
          path: result.path,
          ...(result.leftOutFiles ? { leftOutFiles: result.leftOutFiles } : {}),
        }
      : null,
    failure:
      row.state === "failed"
        ? failureText(row.failure_code, viewer.isTeam)
        : null,
    undoUntil:
      row.state === "confirmed" && confirmedAt && result && !isAdded(draft)
        ? new Date(
            confirmedAt.getTime() + VEO_AGENT_LIMITS.undoMinutes * 60_000,
          ).toISOString()
        : null,
    version: row.version,
    createdAt: row.created_at.toISOString(),
    ...(draft?.group ? { group: draft.group } : {}),
  };
}

/** What a person is told when the AI could not be used. */
export function failureText(code: string | null, isTeam = false): string {
  switch (code) {
    case "AI_DISABLED":
      return `The AI that reads your messages is switched off. Nothing was created.${isTeam ? " An admin can turn it on in Platform → AI." : ""}`;
    case "AI_NOT_CONFIGURED":
      return "The AI that reads your messages has no key set up yet. Nothing was created.";
    case "AI_PERSON_LIMIT":
      return "That's the most I can read for you in ten minutes. Nothing was created. Try again a little later.";
    case "AI_RATE_LIMITED":
    case "AI_BUDGET_REACHED":
      return "The AI is busy or its limit is reached. Nothing was created. Try again in a few minutes.";
    case "CREATE_FAILED":
      return "I could not make it. Nothing was created. Try again.";
    default:
      return "I could not reach the AI service. Nothing was created. Try again in a minute.";
  }
}

const PRIORITY_WORDS: Record<TaskPriority, string> = {
  low: "low",
  medium: "medium",
  high: "high",
  urgent: "urgent",
};

/** Which files did not go with a ticket, when any. */
const leftOutText = (names: readonly string[] = []) =>
  names.length === 0
    ? ""
    : `\nI couldn't attach ${names.join(", ")}. You can add ${names.length === 1 ? "it" : "them"} from the ticket.`;

/**
 * The chat message that stands for a card, in plain words: it shows in
 * places that do not draw cards (push, search, old apps) and its change is
 * what tells open chats to look at the card again. Each state reads
 * differently on purpose.
 */
export function renderBody(row: ProposalRow): string {
  const draft = storedDraftOf(row);
  if (draft?.kind === "message") {
    switch (row.state) {
      case "confirmed":
        return `Sent to ${draft.to.name}.`;
      case "cancelled":
        return `Cancelled: nothing was sent to ${draft.to.name}.`;
      default:
        return `Message ready to send to ${draft.to.name}: ${draft.text}`;
    }
  }
  if (draft?.kind === "ticket" && draft.target) {
    const { number, reopens } = draft.target;
    if (row.state === "confirmed") {
      const result = row.result as StoredResult | null;
      return `Done: I added that to your support ticket #${number}${reopens ? ", and it is open again" : ""}.${leftOutText(result?.leftOutFiles)}`;
    }
    return row.state === "pending"
      ? `Ready to ${reopens ? "reopen" : "add to"} your support ticket #${number} "${draft.title}"${reopens ? " and send this" : ""}: ${draft.content}`
      : `Cancelled: nothing was added to ticket #${number}.`;
  }
  const title =
    draft?.kind === "task" || draft?.kind === "ticket" ? draft.title : "";
  const what =
    draft?.kind === "ticket"
      ? draft.ticketKind === "feedback"
        ? "feedback"
        : "support ticket"
      : "task";
  switch (row.state) {
    case "needs_input": {
      const question = row.question as VeoAgentQuestion | null;
      return question?.text ?? "I need a little more to go on.";
    }
    case "pending":
      return draft?.kind === "task"
        ? `Task ready to confirm: ${title}${draft.assignee ? ` (for ${draft.assignee.name})` : ""}, ${draft.category}, ${PRIORITY_WORDS[draft.priority]} priority.`
        : `Ready to send to support: ${title} (${draft?.kind === "ticket" ? draft.category : "other"}).`;
    case "confirmed": {
      const result = row.result as StoredResult | null;
      const number = result?.number ? `#${result.number} ` : "";
      const done = `${number}"${result?.title ?? title}"`;
      if (draft?.kind !== "ticket") return `Done: ${what} ${done} was created.`;
      const missing = leftOutText(result?.leftOutFiles);
      if (draft.ticketKind === "problem") {
        return `Done: ${what} ${done} was created. We'll message you here when it's resolved.${missing}`;
      }
      return `Thanks! Your ${draft.category === "idea" ? "idea" : "feedback"} is with the team for review. (${done})${missing}`;
    }
    case "cancelled":
      if (draft?.kind === "ask") {
        // Read at last, and answered in words.
        if (row.failure_code && row.failure_code !== DROPPED)
          return "I could read it this time.";
        if (!draft.help) return "OK, I dropped that.";
        return draft.help.solved ? "Good to hear that's solved." : "OK.";
      }
      return `Cancelled: ${what} "${title}" was not created.`;
    case "undone":
      return `Undone: ${what} "${title}" was taken back.`;
    case "failed":
      return failureText(row.failure_code);
  }
}

export function resultOf(value: unknown): StoredResult | null {
  const record = asRecord(value);
  return record ? (record as unknown as StoredResult) : null;
}
