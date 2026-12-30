import type { Generated } from "kysely";

/** One row: whether AI features are on, and how they reach the provider. */
export interface AiSettingsTable {
  id: Generated<boolean>;
  enabled: Generated<boolean>;
  provider: Generated<string>;
  model: Generated<string>;
  /** The provider key, encrypted with the server's secret key. */
  api_key_encrypted: string | null;
  api_key_last4: string | null;
  /** The provider workspace a key made outside one must name (Anthropic). */
  workspace_id: string | null;
  /** Numeric: read as a string. */
  monthly_budget_usd: string | null;
  /** Model ids behind economy / balanced / best ({} = the defaults). */
  tier_models: Generated<Record<string, string>>;
  /** "auto" | "low" | "medium" | "high". */
  effort: Generated<string>;
  /** Learner comments (names removed) may be sent to the AI provider. */
  use_learner_comments: Generated<boolean>;
  /** Confusion summaries may go to the AI apps staff connect. */
  share_confusion_summaries: Generated<boolean>;
  updated_by: string | null;
  updated_at: Generated<Date>;
}

/** One connected AI provider and its key (encrypted). */
export interface AiProviderKeyTable {
  provider: string;
  api_key_encrypted: string;
  api_key_last4: string | null;
  /** Anthropic: the workspace a key made outside one must name. */
  workspace_id: string | null;
  updated_by: string | null;
  updated_at: Generated<Date>;
}

/** A model an admin added, with its price. Numerics read as strings. */
export interface AiCustomModelTable {
  id: string;
  provider: string;
  label: string;
  input_usd_per_million: string;
  output_usd_per_million: string;
  cache_read_usd_per_million: Generated<string>;
  effort: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
}

export type AiUsageStatus = "ok" | "error" | "refused" | "cancelled";

/** Whether a provider is left alone for now (20261231120000). */
export interface AiProviderHealthTable {
  provider: string;
  /** In a row, over all servers. */
  failures: Generated<number>;
  paused_until: Date | null;
  updated_at: Generated<Date>;
}

/** What a month's calls cost (UTC); a trigger on `ai_usage` keeps it. */
export interface AiUsageMonthlyTable {
  /** The month's first day. */
  month: Date;
  /** Numeric: read as a string. */
  cost_usd: Generated<string>;
  updated_at: Generated<Date>;
}

/** One call to the AI provider. */
export interface AiUsageTable {
  id: Generated<string>;
  user_id: string | null;
  /** `coding.generate`, `coding.revise`, … */
  feature: string;
  provider: string;
  model: string;
  status: AiUsageStatus;
  error_code: string | null;
  /** What the call was for (an exercise id), when it has one. */
  subject_id: string | null;
  input_tokens: Generated<number>;
  output_tokens: Generated<number>;
  cache_read_tokens: Generated<number>;
  cache_write_tokens: Generated<number>;
  /** Numeric: read as a string. */
  cost_usd: Generated<string>;
  duration_ms: Generated<number>;
  /** Where the call came from: the app, or a teacher's own assistant. */
  via: Generated<"app" | "mcp">;
  /** Which version of the instructions wrote the answer, when known. */
  recipe_version: Generated<string | null>;
  created_at: Generated<Date>;
}
