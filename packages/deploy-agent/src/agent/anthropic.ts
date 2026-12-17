import Anthropic from "@anthropic-ai/sdk";
import {
  PROVIDERS,
  type ChatModel,
  type ModelOptions,
  type ModelTurn,
  type ToolCall,
} from "./model.ts";

/** Claude through the Anthropic SDK (Messages API, our own tool loop). */
export function createClaudeModel(options: ModelOptions): ChatModel {
  // No key: the SDK also finds ANTHROPIC_API_KEY or an `ant auth login` sign-in.
  const headers = options.workspaceId
    ? { "anthropic-workspace-id": options.workspaceId }
    : undefined;
  const client = options.apiKey
    ? new Anthropic({ apiKey: options.apiKey, defaultHeaders: headers })
    : new Anthropic({ defaultHeaders: headers });
  const model = options.model ?? PROVIDERS.claude.model;
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  const tools: Anthropic.Beta.BetaTool[] = options.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
    eager_input_streaming: true,
  }));

  return {
    label: `Claude (${model})`,
    model,
    async send({ outcomes = [], text }) {
      const content: Anthropic.Beta.BetaContentBlockParam[] = outcomes.map(
        (outcome) => ({
          type: "tool_result",
          tool_use_id: outcome.call.id,
          content: outcome.output,
          is_error: outcome.isError,
        }),
      );
      if (text) content.push({ type: "text", text });
      messages.push({ role: "user", content });

      const stream = client.beta.messages.stream({
        model,
        max_tokens: 32_000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "medium" },
        cache_control: { type: "ephemeral" },
        system: [{ type: "text", text: options.system }],
        tools,
        messages,
      });
      const message = await stream.finalMessage();
      // Kept exactly as returned: thinking blocks must come back unchanged.
      messages.push({ role: "assistant", content: message.content });

      const calls: ToolCall[] = [];
      let said = "";
      for (const block of message.content) {
        if (block.type === "text") said += block.text;
        else if (block.type === "tool_use")
          calls.push({ id: block.id, name: block.name, input: block.input });
      }
      const usage = {
        input: message.usage.input_tokens ?? 0,
        output: message.usage.output_tokens ?? 0,
        cacheRead: message.usage.cache_read_input_tokens ?? 0,
        cacheWrite: message.usage.cache_creation_input_tokens ?? 0,
      };
      let ending: ModelTurn["ending"] = calls.length > 0 ? "tools" : "done";
      if (message.stop_reason === "refusal") ending = "refused";
      else if (message.stop_reason === "max_tokens") ending = "cut";
      // A cut-off turn may hold a half-written tool call: do not run it.
      if (ending !== "tools") {
        if (calls.length > 0) messages.pop();
        return { text: said, calls: [], ending, usage };
      }
      return { text: said, calls, ending, usage };
    },
  };
}
