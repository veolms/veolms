import type { ColumnType, Generated } from "kysely";

/**
 * What confuses one lecture's learners, as the AI summarised it from their
 * comments (names removed) and quiz answers. One row per lecture; holds no
 * learner text.
 */
export interface LessonConfusionSummaryTable {
  lesson_id: string;
  course_id: string;
  /** `{ concepts: [{ concept, confuses, comments, wrongShare }] }`. */
  summary: unknown;
  /** How many comments the lecture had when this was built. */
  comment_count: number;
  /** How many quiz answers went into it. */
  answer_count: number;
  /** A hash of what was sent: the same input is never summarised twice. */
  input_hash: string;
  model: string | null;
  built_by: string | null;
  built_at: Generated<Date>;
}

/**
 * One row per VeoAI tool call: who, which tool, which course, from where and
 * how it ended. Also the count behind the per-teacher limit. Holds no input
 * or output text.
 */
export interface VeoAiToolCallTable {
  id: Generated<string>;
  user_id: string;
  tool: string;
  /** The plain tool or door it is reached through, and its action there. */
  door: string;
  action: string | null;
  kind: "read" | "change" | "confirm";
  course_id: string | null;
  /** The AI app connection; null from the app. */
  connection_id: string | null;
  via: "app" | "mcp";
  outcome: "ok" | "refused" | "failed" | "limited";
  /** The course and other ids the call reached. */
  touched_ids: Generated<string[]>;
  created_at: Generated<Date>;
  /** Set once when the call ends; the row is frozen from then on. */
  finished_at: Date | null;
}

/** One draft an AI app saved: which part of the video each item is from. */
export interface VeoAiDraftTable {
  id: Generated<string>;
  user_id: string;
  connection_id: string | null;
  kind: "quiz" | "note" | "lab";
  course_id: string;
  lesson_id: string;
  item_id: string;
  /** `[{ item, from, to }]`, in seconds of the video. */
  sources: ColumnType<unknown, string, string>;
  without_transcript: boolean;
  /** The notes draft it replaced; kept for a lesson's newest saves only. */
  previous: ColumnType<unknown, string | null, string | null>;
  created_at: Generated<Date>;
}

/** One staff person's stand-in code for one learner (`L-K7QF2M`). */
export interface LearnerCodeTable {
  staff_id: string;
  learner_id: string;
  code: string;
  created_at: Generated<Date>;
}

/**
 * One request a connected AI app made for a person to confirm inside
 * ProCodrr: publish, delete, money, access. Nothing runs until the click.
 */
export interface PendingActionTable {
  id: Generated<string>;
  user_id: string;
  connection_id: string | null;
  door: string;
  action: string;
  course_id: string | null;
  /** The input the action runs with after the click. */
  input: unknown;
  /** The version stamp of the thing it touches when asked; null for a new thing. */
  stamp: string | null;
  /** The chat's copy (learner codes) and the page's copy (real names). */
  chat_summary: string;
  page_summary: string;
  proof_asked: Generated<boolean>;
  state: Generated<
    | "waiting"
    | "running"
    | "done"
    | "cancelled"
    | "expired"
    | "failed"
    | "undone"
  >;
  /** How it ended: the made thing's id, an error's words, the way back. */
  result: ColumnType<
    { id?: string; error?: string; undo?: unknown[] } | null,
    string | null | undefined,
    string | null
  >;
  created_at: Generated<Date>;
  expires_at: Date;
  seen_at: Date | null;
  decided_at: Date | null;
}

/** An AI app that may ask to connect: by its own web file, or self-registered. */
export interface AiClientTable {
  /** `cimd`: the file's web address; `dcr`: an id of ours (`veo_client_...`). */
  id: string;
  kind: "cimd" | "dcr";
  name: string;
  redirect_uris: ColumnType<string[], string, string>;
  /** When the web file was last read; null for `dcr`. */
  fetched_at: Date | null;
  created_at: Generated<Date>;
}

/** One staff person's connected AI app, or one personal key. */
export interface AiConnectionTable {
  id: Generated<string>;
  user_id: string;
  client_id: string | null;
  app_name: string;
  return_host: string | null;
  kind: "oauth" | "key";
  /** The app is known by its own website; false shows as "Unverified". */
  checked: Generated<boolean>;
  scopes: string[];
  created_at: Generated<Date>;
  last_used_at: Date | null;
  /** The passkey or code check it was made with: it ends 90 days later. */
  last_mfa_at: Date;
  revoked_at: Date | null;
}

/** A one-time code of a browser sign-in, swapped for tokens within a minute. */
export interface AiAuthCodeTable {
  code_hash: string;
  client_id: string;
  user_id: string;
  redirect_uri: string;
  code_challenge: string;
  scopes: string[];
  mfa_at: Date;
  expires_at: Date;
  used_at: Date | null;
  /** The connection made from it, so a code used twice ends it. */
  connection_id: string | null;
}

/** An access token, refresh token or personal key; only its hash is kept. */
export interface AiConnectionTokenTable {
  token_hash: string;
  connection_id: string;
  kind: "access" | "refresh" | "key";
  expires_at: Date;
  /** Set when a refresh token was swapped for new ones. */
  replaced_at: Date | null;
}
