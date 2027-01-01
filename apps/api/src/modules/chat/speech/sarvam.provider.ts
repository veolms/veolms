import type { ChatSpeechOutput } from "@veolms/contracts";

/**
 * Sarvam AI speech-to-text (saaras:v4), one part of at most 30 s per call.
 * Docs: https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe
 *
 * - English: `translate` (any spoken language → English text).
 * - Hindi: `transcribe` with hi-IN (Devanagari).
 * - Hinglish: `translit` (everything in English letters: "tum kya kar
 *   rahe ho", English words as spoken), language detected. `codemix` was
 *   used before 10 Dec 2026 but writes the Hindi in Devanagari.
 * `keyterms` makes it spell our names right (tested 9 Dec 2026: "Claude",
 * "ProCodrr", "BITS Pilani" were wrong without it, right with it).
 */
const ENDPOINT = "https://api.sarvam.ai/speech-to-text";
const MODEL = "saaras:v4";
const TIMEOUT_MS = 20_000;

export type SpeechProviderErrorCode =
  | "timeout"
  | "network"
  | "rejected"
  | "rate_limited"
  | "unavailable"
  | "bad_response";

export class SpeechProviderError extends Error {
  readonly code: SpeechProviderErrorCode;

  constructor(code: SpeechProviderErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface SpeechProvider {
  transcribe(input: {
    wav: Uint8Array;
    output: ChatSpeechOutput;
    keyterms: readonly string[];
  }): Promise<string>;
}

const MODES: Record<ChatSpeechOutput, { mode: string; language: string }> = {
  en: { mode: "translate", language: "unknown" },
  hi: { mode: "transcribe", language: "hi-IN" },
  hinglish: { mode: "translit", language: "unknown" },
};

export function createSarvamProvider(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): SpeechProvider {
  async function once(
    wav: Uint8Array,
    output: ChatSpeechOutput,
    keyterms: readonly string[],
  ) {
    const form = new FormData();
    form.append(
      "file",
      new Blob([wav as Uint8Array<ArrayBuffer>], { type: "audio/wav" }),
      "speech.wav",
    );
    form.append("model", MODEL);
    form.append("mode", MODES[output].mode);
    form.append("language_code", MODES[output].language);
    if (keyterms.length > 0) form.append("keyterms", JSON.stringify(keyterms));

    let response: Response;
    try {
      response = await fetchImpl(ENDPOINT, {
        method: "POST",
        headers: { "api-subscription-key": apiKey },
        body: form,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const name = (error as { name?: string }).name;
      throw new SpeechProviderError(
        name === "TimeoutError" || name === "AbortError"
          ? "timeout"
          : "network",
        "The speech service did not answer.",
      );
    }
    if (response.status === 429) {
      throw new SpeechProviderError("rate_limited", "Speech service is busy.");
    }
    if (response.status >= 500) {
      throw new SpeechProviderError(
        "unavailable",
        `Speech service error ${response.status}.`,
      );
    }
    if (!response.ok) {
      // A key or request problem: never the speaker's fault, never retried.
      throw new SpeechProviderError(
        "rejected",
        `Speech service refused the request (${response.status}).`,
      );
    }
    const body = (await response.json().catch(() => null)) as {
      transcript?: unknown;
    } | null;
    if (!body || typeof body.transcript !== "string") {
      throw new SpeechProviderError("bad_response", "Unexpected answer.");
    }
    return body.transcript.trim();
  }

  return {
    async transcribe({ wav, output, keyterms }) {
      try {
        return await once(wav, output, keyterms);
      } catch (error) {
        // One retry for a blip (network, 5xx, busy); not for a refusal.
        if (
          error instanceof SpeechProviderError &&
          error.code !== "rejected" &&
          error.code !== "bad_response"
        ) {
          await new Promise((resolve) => setTimeout(resolve, 400));
          return await once(wav, output, keyterms);
        }
        throw error;
      }
    },
  };
}
