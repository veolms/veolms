import type {
  AiDecideRequest,
  AiDecideResult,
  AiDecisionAnswer,
  AiDecisionPart,
  AiDecisionQuestion,
} from "./provider.ts";

/**
 * The Gemini Decisions API as the SDK's `decisions.create` takes and gives
 * it. Kept as plain functions so the mapping is testable without a network.
 */
export interface DecisionsClientBody {
  model: string;
  input: Array<Record<string, unknown>>;
  questions: Record<string, Record<string, unknown>>;
}

interface RawAnswer {
  type?: string;
  noul?: number;
  choice?: string;
  score?: number;
  confidence?: number;
  probabilities?: Record<string, number>;
}

export interface RawDecisionResponse {
  answers?: Record<string, RawAnswer>;
  usage?: { total_input_tokens?: number };
}

const toPart = (part: AiDecisionPart): Record<string, unknown> =>
  part.kind === "text"
    ? { type: "text", text: part.text }
    : {
        type: part.type,
        mime_type: part.mimeType,
        data: Buffer.from(part.data).toString("base64"),
      };

const toQuestion = (question: AiDecisionQuestion): Record<string, unknown> => {
  switch (question.type) {
    case "noul":
      return { type: "noul", instructions: question.instructions };
    case "choice":
      return {
        type: "choice",
        instructions: question.instructions,
        criteria: question.options,
      };
    case "score":
      return {
        type: "score",
        instructions: question.instructions,
        criteria: question.levels,
      };
  }
};

export function toDecisionsBody(request: AiDecideRequest): DecisionsClientBody {
  return {
    model: request.model,
    input: request.input.map(toPart),
    questions: Object.fromEntries(
      Object.entries(request.questions).map(([id, question]) => [
        id,
        toQuestion(question),
      ]),
    ),
  };
}

const unit = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : 0;

function toAnswer(raw: RawAnswer): AiDecisionAnswer | null {
  if (raw.type === "noul")
    return {
      type: "noul",
      probability: unit(raw.noul),
      confidence: unit(raw.confidence),
    };
  if (raw.type === "choice" && typeof raw.choice === "string")
    return {
      type: "choice",
      choice: raw.choice,
      probabilities: raw.probabilities ?? {},
      confidence: unit(raw.confidence),
    };
  if (raw.type === "score" && typeof raw.score === "number")
    return {
      type: "score",
      score: raw.score,
      confidence: unit(raw.confidence),
    };
  return null;
}

/** An answer the model did not give (or in another shape) is left out. */
export function fromDecisionsResponse(
  model: string,
  response: RawDecisionResponse,
): AiDecideResult {
  const answers: Record<string, AiDecisionAnswer> = {};
  for (const [id, raw] of Object.entries(response.answers ?? {})) {
    const answer = toAnswer(raw);
    if (answer) answers[id] = answer;
  }
  return {
    answers,
    model,
    usage: {
      inputTokens: Math.max(0, response.usage?.total_input_tokens ?? 0),
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
  };
}
