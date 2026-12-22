import {
  AiProviderError,
  type AiCredentials,
  type AiDecideRequest,
  type AiDecideResult,
  type AiDecisionAnswer,
  type AiProvider,
  type AiScoreRequest,
  type AiScoreResult,
} from "./provider.ts";

/** TypeSafe's API for Jev ("System One": typed questions about a text). */
const ENDPOINT = "https://api.typesafe.ai/v1/systemone";
/** One scoring call is short (Jev answers in well under a second). */
const TIMEOUT_MS = 30_000;
/** The id of the score question each request asks. */
const QUESTION_ID = "answer";
/** The id of the optional choice question asked with it. */
const CHOICE_ID = "choice";

interface ScoreReply {
  model?: unknown;
  answers?: Record<
    string,
    {
      score?: unknown;
      confidence?: unknown;
      choice?: unknown;
      probabilities?: unknown;
    }
  >;
  usage?: { input_tokens?: unknown; output_tokens?: unknown };
}

const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : 0;

function errorFor(status: number): AiProviderError {
  if (status === 401 || status === 403)
    return new AiProviderError(
      "invalid_key",
      "TypeSafe refused the API key. Check it in Platform → AI.",
    );
  if (status === 429)
    return new AiProviderError(
      "rate_limited",
      "TypeSafe says to slow down. Try again in a minute.",
    );
  if (status === 529 || status >= 500)
    return new AiProviderError(
      "overloaded",
      "TypeSafe is busy. Try again shortly.",
    );
  return new AiProviderError(
    "bad_request",
    `TypeSafe could not read the request (${status}).`,
  );
}

/**
 * Jev by TypeSafe. It writes no text: it scores a text (the "state")
 * against levels and says how sure it is. So it serves only `score`; the
 * JSON features (questions, revisions) can't use it, and Platform → AI
 * offers it only for scoring written quiz answers.
 */
export function createTypesafeProvider(
  credentials: AiCredentials,
  fetchImpl: typeof fetch = fetch,
): AiProvider {
  /** One System One call; the reply is parsed, errors are explained. */
  async function call(
    body: Record<string, unknown>,
    outer?: AbortSignal,
  ): Promise<ScoreReply> {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const signal = outer ? AbortSignal.any([outer, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetchImpl(ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${credentials.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch {
      if (outer?.aborted)
        throw new AiProviderError("cancelled", "The call was stopped.");
      throw new AiProviderError(
        "network",
        "Could not reach TypeSafe. Try again shortly.",
      );
    }
    if (!response.ok) throw errorFor(response.status);
    try {
      return (await response.json()) as ScoreReply;
    } catch {
      throw new AiProviderError(
        "unknown",
        "TypeSafe sent an unreadable reply.",
      );
    }
  }

  return {
    generateJson() {
      return Promise.reject(
        new AiProviderError(
          "bad_request",
          "Jev scores answers; it does not write text.",
        ),
      );
    },

    async score(request: AiScoreRequest): Promise<AiScoreResult> {
      const reply = await call(
        {
          model: request.model,
          state: request.state,
          questions: {
            [QUESTION_ID]: {
              type: "score",
              instructions: request.instructions,
              criteria: request.criteria,
            },
            ...(request.choice
              ? {
                  [CHOICE_ID]: {
                    type: "choice",
                    instructions: request.choice.instructions,
                    criteria: request.choice.options,
                  },
                }
              : {}),
          },
        },
        request.signal,
      );
      const answer = reply.answers?.[QUESTION_ID];
      const score = answer?.score;
      const confidence = answer?.confidence;
      const top = request.criteria.length - 1;
      if (
        typeof score !== "number" ||
        !Number.isFinite(score) ||
        score < 0 ||
        score > top ||
        typeof confidence !== "number" ||
        !Number.isFinite(confidence)
      )
        throw new AiProviderError("unknown", "TypeSafe sent no usable score.");
      // The choice only adds to the score: a missing or unknown one is
      // dropped, never a failed call.
      const picked = reply.answers?.[CHOICE_ID]?.choice;
      const choice =
        request.choice &&
        typeof picked === "string" &&
        Object.hasOwn(request.choice.options, picked)
          ? picked
          : null;
      return {
        score,
        confidence: Math.min(1, Math.max(0, confidence)),
        choice,
        model: typeof reply.model === "string" ? reply.model : request.model,
        usage: {
          inputTokens: count(reply.usage?.input_tokens),
          outputTokens: count(reply.usage?.output_tokens),
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      };
    },

    /** Closed questions about a text: pick one of a list, or a level. */
    async decide(request: AiDecideRequest): Promise<AiDecideResult> {
      const reply = await call(
        {
          model: request.model,
          state: request.input.map((part) => part.text).join("\n\n"),
          questions: Object.fromEntries(
            Object.entries(request.questions).map(([id, question]) => [
              id,
              question.type === "choice"
                ? {
                    type: "choice",
                    instructions: question.instructions,
                    criteria: question.options,
                  }
                : {
                    type: "score",
                    instructions: question.instructions,
                    criteria: question.levels,
                  },
            ]),
          ),
        },
        request.signal,
      );
      // An answer Jev did not give, or gave in another shape, is left out:
      // the agent reads a missing answer as "not sure".
      const answers: Record<string, AiDecisionAnswer> = {};
      for (const [id, question] of Object.entries(request.questions)) {
        const raw = reply.answers?.[id];
        const confidence = unit(raw?.confidence);
        if (question.type === "choice") {
          const picked = raw?.choice;
          if (
            typeof picked !== "string" ||
            !Object.hasOwn(question.options, picked)
          )
            continue;
          answers[id] = {
            type: "choice",
            choice: picked,
            probabilities: probabilitiesOf(
              raw?.probabilities,
              picked,
              confidence,
            ),
            confidence,
          };
        } else if (
          typeof raw?.score === "number" &&
          Number.isFinite(raw.score)
        ) {
          answers[id] = { type: "score", score: raw.score, confidence };
        }
      }
      return {
        answers,
        model: typeof reply.model === "string" ? reply.model : request.model,
        usage: {
          inputTokens: count(reply.usage?.input_tokens),
          outputTokens: count(reply.usage?.output_tokens),
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      };
    },
  };
}

const unit = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : 0;

/** Jev's own spread over the options when it sends one, else the pick alone. */
function probabilitiesOf(
  raw: unknown,
  picked: string,
  confidence: number,
): Record<string, number> {
  if (raw && typeof raw === "object") {
    const spread = Object.entries(raw as Record<string, unknown>).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === "number" && Number.isFinite(entry[1]),
    );
    if (spread.length > 0) return Object.fromEntries(spread);
  }
  return { [picked]: confidence };
}
