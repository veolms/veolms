/**
 * What every AI provider does for the features: take instructions and a
 * JSON schema, give back JSON text and what it cost in tokens. One file per
 * provider implements it (anthropic, openai, gemini, xai); the AI service
 * picks one by the model's provider. Features never import a provider:
 * they call the AI service.
 *
 * A new provider: one more file here that turns this request into the
 * provider's API call and its answer back into AiJsonResult, mapping its
 * errors to AiProviderError, then one line in ai.service.ts.
 */
export interface AiJsonRequest {
  model: string;
  /** Instructions that are the same on every call (cached by the provider). */
  system: string;
  /** This call's material: the course, the brief, the current question. */
  user: string;
  /** JSON Schema the answer must follow. */
  schema: Record<string, unknown>;
  maxTokens: number;
  /** How hard it thinks; null: the model has no such setting. */
  effort: "low" | "medium" | "high" | null;
  signal?: AbortSignal;
  /** Called while the answer streams in, with the characters so far. */
  onProgress?: (chars: number) => void;
}

/**
 * Tokens of one call. `inputTokens` are fresh input only: an adapter whose
 * provider counts cached tokens inside its input total takes them out, so
 * the cost formula is the same for every provider. Thinking tokens count
 * as output (every provider bills them as output).
 */
export interface AiUsageCounts {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface AiJsonResult {
  text: string;
  /** The model that answered (a fallback model, after a refusal). */
  model: string;
  usage: AiUsageCounts;
  /** `cut_off`: the answer hit the token limit and is incomplete. */
  ending: "complete" | "cut_off" | "refused";
}

/** How the server reaches a provider: its key, and a workspace if one is needed. */
export interface AiCredentials {
  apiKey: string;
  workspaceId: string | null;
}

/** A provider failure the service can explain to the person. */
export type AiProviderErrorCode =
  | "invalid_key"
  | "workspace_required"
  | "rate_limited"
  | "overloaded"
  | "bad_request"
  | "cancelled"
  | "network"
  | "unknown";

export class AiProviderError extends Error {
  readonly code: AiProviderErrorCode;

  constructor(code: AiProviderErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "AiProviderError";
  }
}

/**
 * Score a text against levels, lowest first (Jev). `score` is a position
 * on `criteria`, from 0 to its last index, and may fall between two levels.
 */
export interface AiScoreRequest {
  model: string;
  /** The text to judge. */
  state: string;
  /** What to judge it on. */
  instructions: string;
  /** The levels, lowest first. */
  criteria: string[];
  /**
   * A second question about the same text, asked in the same call: which
   * of these options fits it best (option name -> what it means).
   */
  choice?: AiScoreChoice;
  signal?: AbortSignal;
}

export interface AiScoreChoice {
  instructions: string;
  options: Record<string, string>;
}

export interface AiScoreResult {
  score: number;
  /** 0 to 1: how sure the model is of that score. */
  confidence: number;
  /** The option picked for `choice`; null or absent when none was asked or usable. */
  choice?: string | null;
  model: string;
  usage: AiUsageCounts;
}

/** One piece of what a decision is about: text, or a file the model reads. */
export type AiDecisionPart =
  | { kind: "text"; text: string }
  | {
      kind: "media";
      type: "image" | "audio" | "video" | "document";
      mimeType: string;
      data: Uint8Array;
    };

/**
 * A closed-set question about the input. The model answers with a
 * probability, never with text (Gemini Decisions API).
 */
export type AiDecisionQuestion =
  | { type: "noul"; instructions: string }
  | {
      type: "choice";
      instructions: string;
      /** Option id -> what it means. */
      options: Record<string, string>;
    }
  | {
      type: "score";
      instructions: string;
      /** The levels, lowest first. */
      levels: string[];
    };

export type AiDecisionAnswer =
  | { type: "noul"; probability: number; confidence: number }
  | {
      type: "choice";
      choice: string;
      probabilities: Record<string, number>;
      confidence: number;
    }
  | { type: "score"; score: number; confidence: number };

export interface AiDecideRequest {
  model: string;
  input: AiDecisionPart[];
  /** Question id -> question. All are answered against the same input. */
  questions: Record<string, AiDecisionQuestion>;
  signal?: AbortSignal;
}

export interface AiDecideResult {
  answers: Record<string, AiDecisionAnswer>;
  model: string;
  usage: AiUsageCounts;
}

export interface AiProvider {
  generateJson(request: AiJsonRequest): Promise<AiJsonResult>;
  /** Only scoring providers (TypeSafe's Jev) have it. */
  score?(request: AiScoreRequest): Promise<AiScoreResult>;
  /** Only Gemini's Decisions API has it. */
  decide?(request: AiDecideRequest): Promise<AiDecideResult>;
}
