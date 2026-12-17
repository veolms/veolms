import { GoogleGenAI, type Content, type Part } from "@google/genai";
import {
  PROVIDERS,
  type ChatModel,
  type ModelOptions,
  type ModelTurn,
  type ToolCall,
} from "./model.ts";

/** Gemini through the Google Gen AI SDK, with our own tool loop. */
export function createGeminiModel(options: ModelOptions): ChatModel {
  const ai = new GoogleGenAI({
    apiKey:
      options.apiKey ??
      process.env.GEMINI_API_KEY ??
      process.env.GOOGLE_API_KEY,
  });
  const model = options.model ?? PROVIDERS.gemini.model;
  const contents: Content[] = [];
  /** Ids we made up because Gemini gave none: not sent back. */
  const madeUpIds = new Set<string>();
  const functionDeclarations = options.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parametersJsonSchema: tool.inputSchema,
  }));

  return {
    label: `Gemini (${model})`,
    model,
    async send({ outcomes = [], text }) {
      const parts: Part[] = outcomes.map((outcome) => ({
        functionResponse: {
          ...(madeUpIds.has(outcome.call.id) ? {} : { id: outcome.call.id }),
          name: outcome.call.name,
          response: outcome.isError
            ? { error: outcome.output }
            : { output: outcome.output },
        },
      }));
      if (text) parts.push({ text });
      contents.push({ role: "user", parts });

      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction: options.system,
          tools: [{ functionDeclarations }],
          maxOutputTokens: 32_000,
        },
      });
      const candidate = response.candidates?.[0];
      // Kept whole: Gemini needs its thought signatures back.
      if (candidate?.content) contents.push(candidate.content);

      const calls: ToolCall[] = (response.functionCalls ?? []).map(
        (call, index) => {
          const id = call.id ?? `made_up_${contents.length}_${index}`;
          if (!call.id) madeUpIds.add(id);
          return { id, name: call.name ?? "", input: call.args ?? {} };
        },
      );
      let said = "";
      for (const part of candidate?.content?.parts ?? [])
        if (part.text && !part.thought) said += part.text;

      // promptTokenCount includes the cached ones; thinking is billed as output.
      const meta = response.usageMetadata;
      const cached = meta?.cachedContentTokenCount ?? 0;
      const usage = {
        input: (meta?.promptTokenCount ?? 0) - cached,
        output:
          (meta?.candidatesTokenCount ?? 0) + (meta?.thoughtsTokenCount ?? 0),
        cacheRead: cached,
        cacheWrite: 0,
      };
      const reason = candidate?.finishReason;
      let ending: ModelTurn["ending"] = calls.length > 0 ? "tools" : "done";
      if (
        !candidate ||
        reason === "SAFETY" ||
        reason === "PROHIBITED_CONTENT" ||
        reason === "BLOCKLIST"
      )
        ending = "refused";
      else if (reason === "MAX_TOKENS") ending = "cut";
      if (ending !== "tools" && calls.length > 0) {
        if (candidate?.content) contents.pop();
        return { text: said, calls: [], ending, usage };
      }
      return { text: said, calls, ending, usage };
    },
  };
}
