import OpenAI from "openai";
import { normalise, toProviderError } from "./openai.provider.ts";
import type {
  AiCredentials,
  AiJsonRequest,
  AiJsonResult,
  AiProvider,
} from "./provider.ts";
import { strictSchema } from "./schema-tools.ts";

/** Its own setting, unknown to the `openai` SDK. */
type DeepSeekRequest = OpenAI.ChatCompletionCreateParamsStreaming & {
  thinking: { type: "enabled" | "disabled" };
};

/**
 * DeepSeek, through the official `openai` SDK: it serves the Chat Completions
 * API at its own address. It promises JSON, not that it follows a schema, so
 * the instructions show the schema and the feature checks what comes back.
 * It thinks first unless told not to, and somebody waits for these texts.
 */
export function createDeepSeekProvider(
  credentials: AiCredentials,
  /** Tests answer the call themselves. */
  fetchImpl?: typeof fetch,
): AiProvider {
  const client = new OpenAI({
    apiKey: credentials.apiKey,
    baseURL: "https://api.deepseek.com",
    maxRetries: 0,
    timeout: 10 * 60_000,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
  return {
    async generateJson(request: AiJsonRequest): Promise<AiJsonResult> {
      const schema = strictSchema(request.schema);
      try {
        const body: DeepSeekRequest = {
          model: request.model,
          messages: [
            {
              role: "system",
              content: `${request.system}\n\nAnswer with JSON only, following this JSON Schema:\n${JSON.stringify(schema)}`,
            },
            { role: "user", content: request.user },
          ],
          max_tokens: request.maxTokens,
          temperature: 0.2,
          response_format: { type: "json_object" },
          thinking: { type: "disabled" },
          stream: true,
          stream_options: { include_usage: true },
        };
        const stream = await client.chat.completions.create(body, {
          signal: request.signal,
        });
        let text = "";
        let model = request.model;
        let finish: string | null = null;
        let usage: OpenAI.CompletionUsage | null = null;
        for await (const chunk of stream) {
          model = chunk.model || model;
          usage = chunk.usage ?? usage;
          const choice = chunk.choices[0];
          finish = choice?.finish_reason ?? finish;
          if (choice?.delta.content) {
            text += choice.delta.content;
            request.onProgress?.(text.length);
          }
        }
        const cached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
        const ending: AiJsonResult["ending"] =
          finish === "content_filter"
            ? "refused"
            : finish === "stop"
              ? "complete"
              : "cut_off";
        return {
          text: ending === "complete" ? normalise(text, request.schema) : text,
          model,
          usage: {
            // The input total includes the cached part.
            inputTokens: Math.max(0, (usage?.prompt_tokens ?? 0) - cached),
            outputTokens: usage?.completion_tokens ?? 0,
            cacheReadTokens: cached,
            cacheWriteTokens: 0,
          },
          ending,
        };
      } catch (error) {
        throw toProviderError(error, "DeepSeek");
      }
    },
  };
}
