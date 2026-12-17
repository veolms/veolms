import OpenAI from "openai";
import {
  PROVIDERS,
  type ChatModel,
  type ModelOptions,
  type ModelTurn,
  type ToolCall,
} from "./model.ts";

/** OpenAI (and Grok, which speaks the same Responses API) with our own tool loop. */
export function createResponsesModel(options: ModelOptions): ChatModel {
  const grok = options.provider === "grok";
  const info = PROVIDERS[grok ? "grok" : "openai"];
  const client = new OpenAI({
    apiKey: options.apiKey ?? process.env[info.envKey],
    baseURL: grok ? "https://api.x.ai/v1" : undefined,
    maxRetries: 2,
    timeout: 10 * 60_000,
  });
  const model = options.model ?? info.model;
  const input: OpenAI.Responses.ResponseInputItem[] = [];
  const tools: OpenAI.Responses.FunctionTool[] = options.tools.map((tool) => ({
    type: "function",
    name: tool.name,
    description: tool.description,
    parameters: tool.inputSchema,
    // Inputs are checked by our own schemas before any tool runs.
    strict: false,
  }));

  return {
    label: `${info.label} (${model})`,
    model,
    async send({ outcomes = [], text }) {
      for (const outcome of outcomes)
        input.push({
          type: "function_call_output",
          call_id: outcome.call.id,
          output: outcome.output,
        });
      if (text) input.push({ role: "user", content: text });

      const response = await client.responses.create({
        model,
        instructions: options.system,
        input,
        tools,
        reasoning: { effort: "medium" },
        max_output_tokens: 32_000,
        // Nothing is stored at OpenAI; the reasoning travels with each request.
        store: false,
        include: ["reasoning.encrypted_content"],
      });
      if (response.status === "failed")
        throw new Error(
          `${info.label} could not answer: ${response.error?.message ?? "unknown error"}`,
        );

      const calls: ToolCall[] = [];
      let refused = false;
      for (const item of response.output) {
        input.push(item as OpenAI.Responses.ResponseInputItem);
        if (item.type === "function_call") {
          let parsed: unknown = {};
          try {
            parsed = item.arguments ? JSON.parse(item.arguments) : {};
          } catch {
            parsed = { __invalid_json: item.arguments };
          }
          calls.push({ id: item.call_id, name: item.name, input: parsed });
        } else if (item.type === "message") {
          refused ||= item.content.some((part) => part.type === "refusal");
        }
      }
      // input_tokens includes the cached ones; output includes reasoning.
      const cached = response.usage?.input_tokens_details?.cached_tokens ?? 0;
      const usage = {
        input: (response.usage?.input_tokens ?? 0) - cached,
        output: response.usage?.output_tokens ?? 0,
        cacheRead: cached,
        cacheWrite: 0,
      };
      let ending: ModelTurn["ending"] = calls.length > 0 ? "tools" : "done";
      if (refused) ending = "refused";
      if (response.status === "incomplete") ending = "cut";
      if (ending !== "tools" && calls.length > 0) {
        // Drop half-made calls so the next request stays valid.
        for (let index = input.length - 1; index >= 0; index--) {
          const item = input[index] as { type?: string };
          if (item.type === "function_call") input.splice(index, 1);
        }
        return { text: response.output_text, calls: [], ending, usage };
      }
      return { text: response.output_text, calls, ending, usage };
    },
  };
}
