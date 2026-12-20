/** The few things our agent needs from any AI provider. */

import type { Usage } from "./usage.ts";

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

export interface ToolOutcome {
  call: ToolCall;
  output: string;
  isError: boolean;
}

export interface ModelTurn {
  /** What the AI said to the creator this turn. */
  text: string;
  calls: ToolCall[];
  /** "refused": the provider declined; "cut": hit the length limit. */
  ending: "done" | "tools" | "refused" | "cut";
  /** Tokens this turn used. */
  usage: Usage;
}

/**
 * One conversation with one provider. Each adapter keeps the history in its
 * provider's own format, so nothing (thinking, signatures) is lost.
 */
export interface ChatModel {
  readonly label: string;
  /** The model id, for the cost estimate. */
  readonly model: string;
  send(input: { outcomes?: ToolOutcome[]; text?: string }): Promise<ModelTurn>;
}

export type ProviderName = "claude" | "openai" | "gemini" | "grok";

export const PROVIDERS: Record<
  ProviderName,
  { label: string; model: string; envKey: string }
> = {
  claude: {
    label: "Claude",
    model: "claude-opus-5-5",
    envKey: "ANTHROPIC_API_KEY",
  },
  openai: { label: "OpenAI", model: "gpt-6.2-sol", envKey: "OPENAI_API_KEY" },
  gemini: {
    label: "Gemini",
    model: "gemini-4-carbon",
    envKey: "GEMINI_API_KEY",
  },
  grok: { label: "Grok", model: "grok-4.7", envKey: "XAI_API_KEY" },
};

/** Guesses the provider from how its key looks. */
export function providerFromKey(key: string): ProviderName | null {
  const value = key.trim();
  if (value.startsWith("sk-ant-")) return "claude";
  if (value.startsWith("xai-")) return "grok";
  if (value.startsWith("AIza")) return "gemini";
  if (value.startsWith("sk-")) return "openai";
  return null;
}

export interface ModelOptions {
  provider: ProviderName;
  apiKey?: string;
  model?: string;
  /** Claude only: needed when the key is not tied to one workspace. */
  workspaceId?: string;
  system: string;
  tools: ToolSpec[];
}

export async function createModel(options: ModelOptions): Promise<ChatModel> {
  switch (options.provider) {
    case "claude":
      return (await import("./anthropic.ts")).createClaudeModel(options);
    case "openai":
    case "grok":
      return (await import("./openai.ts")).createResponsesModel(options);
    case "gemini":
      return (await import("./gemini.ts")).createGeminiModel(options);
  }
}
