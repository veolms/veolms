import type { ColumnType, Generated } from "kysely";

import type { SupportTicketCategory } from "./support.schema.ts";

/** Migration 20261219120000-veo-agent. */

type BigintColumn = ColumnType<
  string,
  string | number | undefined,
  string | number
>;

/** The Veo Agent: a chat member that can never sign in. */
export const VEO_AGENT_USER_ID = "00000000-0000-4000-a000-000000000002";

export type VeoAgentProposalKind = "task" | "ticket" | "ask" | "message";
export type VeoAgentProposalState =
  "needs_input" | "pending" | "confirmed" | "cancelled" | "undone" | "failed";

/** One person's private chat with the agent. */
export interface VeoAgentConversationTable {
  room_id: string;
  user_id: string;
  created_at: Generated<Date>;
  /** The first message the support team may read; null: none. */
  staff_from_seq: ColumnType<
    string | null,
    string | number | null | undefined,
    string | number | null
  >;
  /** Set while a team member answers in the agent's place. */
  taken_at: Date | null;
  taken_by: string | null;
  last_staff_at: Date | null;
  handoff: Generated<number>;
}

/** One card: something the agent offers to make, or a question it asks. */
export interface VeoAgentProposalTable {
  id: string;
  room_id: string;
  user_id: string;
  /** The person's message this came from, and which item of it. */
  source_seq: BigintColumn;
  item: Generated<number>;
  kind: VeoAgentProposalKind;
  state: Generated<VeoAgentProposalState>;
  draft: ColumnType<unknown, string | null | undefined, string | null>;
  question: ColumnType<unknown, string | null | undefined, string | null>;
  result: ColumnType<unknown, string | null | undefined, string | null>;
  /** The agent's chat message that shows the card. */
  message_seq: ColumnType<
    string | null,
    string | number | null | undefined,
    string | number | null
  >;
  decision_model: string | null;
  prompt_version: string | null;
  failure_code: string | null;
  version: Generated<number>;
  /** The job that made it (none for the ones from before jobs). */
  job_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  confirmed_at: Date | null;
}

export type VeoAgentJobStatus = "queued" | "running" | "done" | "failed";

/** One message to the agent, to be read once (20261231110000). */
export interface VeoAgentJobTable {
  id: Generated<string>;
  room_id: string;
  user_id: string;
  source_seq: BigintColumn;
  /** A short message: those sent right after it are read with it. */
  quick: Generated<boolean>;
  with_seqs: Generated<string[]>;
  /** The address of the page they were on before. */
  from_page: string | null;
  /** They said it is one request, whatever it looks like. */
  keep_together: Generated<boolean>;
  /** How often a message it was read from was edited or deleted. */
  changes: Generated<number>;
  status: Generated<VeoAgentJobStatus>;
  attempts: Generated<number>;
  /** Not taken before this moment (a wait before the next try). */
  available_at: Generated<Date>;
  /** Who reads it now, and until when it is theirs. */
  lease_token: string | null;
  lease_until: Date | null;
  /** The answer is saved; it only has to be written into the chat. */
  answered_at: Date | null;
  replies: ColumnType<unknown, string | undefined, string>;
  closed_proposal_id: string | null;
  error_code: string | null;
  created_at: Generated<Date>;
  finished_at: Date | null;
}

/** What the agent wrote to a person for the team, to know what replies mean. */
export interface VeoAgentTeamMessageTable {
  room_id: string;
  seq: BigintColumn;
  ticket_id: string | null;
  /** The team member it came from; null for "your ticket is resolved". */
  sender_id: string | null;
  created_at: Generated<Date>;
}

/**
 * Who an AI part of the agent works for. `trial`: for nobody; it notes what
 * it would have done.
 */
export type VeoAgentFeatureMode = "off" | "trial" | "team" | "all";

export interface VeoAgentFeatureTable {
  feature: string;
  mode: VeoAgentFeatureMode;
  updated_by: string | null;
  updated_at: Generated<Date>;
}

/** A help answer: what the team writes, and what an admin approved. */
export interface VeoHelpAnswerTable {
  id: Generated<string>;
  draft: ColumnType<unknown, string, string>;
  live: ColumnType<unknown, string | null | undefined, string | null>;
  version: Generated<number>;
  approved_by: string | null;
  approved_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Everything the agent decided or did, oldest first. Never changed. */
export interface VeoAgentAuditTable {
  id: Generated<string>;
  at: Generated<Date>;
  user_id: string;
  room_id: string | null;
  source_seq: BigintColumn | null;
  proposal_id: string | null;
  action: string;
  ok: Generated<boolean>;
  model: string | null;
  prompt_version: string | null;
  error_code: string | null;
  detail: ColumnType<unknown, string | undefined, string>;
}

/** What the team changed on a ticket the agent made (20261231200000). */
export interface VeoAgentCorrectionTable {
  id: Generated<string>;
  ticket_id: string;
  changed_by: string | null;
  changed_at: Generated<Date>;
  old_category: SupportTicketCategory;
  new_category: SupportTicketCategory;
  /** Set only when the agent had chosen the owner. */
  old_owner_id: string | null;
  new_owner_id: string | null;
  status: Generated<
    "pending" | "approved" | "rejected" | "withdrawn" | "superseded"
  >;
  /** What the agent is shown, once approved. */
  example_text: string | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  version: Generated<number>;
}

/** Which support people take a category (none set: all support staff). */
export interface SupportRouteTable {
  category: string;
  user_id: string;
  /** Takes the category's tickets while none of its owners can. */
  backup: Generated<boolean>;
  created_at: Generated<Date>;
}

/** Support people who are away: new tickets go to the backup. */
export interface SupportAwayTable {
  user_id: string;
  set_by: string | null;
  since: Generated<Date>;
}
