/**
 * Soniox speech-to-text, for a whole recorded file: upload it, start a job,
 * wait for it, read the text. Soniox keeps the file and the text for 30 days,
 * so both are deleted as soon as we are done with them.
 * Docs: https://soniox.com/docs/stt/async/async-transcription
 *
 * Nothing here logs the key, the audio or the text.
 */
import {
  SpeechProviderError,
  type SpeechProviderErrorCode,
} from "./sarvam.provider.ts";

const MODEL = "stt-async-v6";
const LANGUAGE_HINTS = ["en", "hi"];
/** One call; the upload carries the whole recording. */
const UPLOAD_TIMEOUT_MS = 30_000;
const CALL_TIMEOUT_MS = 15_000;
/** The whole job, from upload to text. */
const JOB_TIMEOUT_MS = 90_000;
const POLL_MS = 1_000;
const RETRY_MS = 500;
/** Extra tries for a step that makes something at Soniox. */
const MAKE_RETRIES = 2;
/** The connection was never made: nothing can have arrived. */
const NEVER_CONNECTED = new Set([
  "UND_ERR_CONNECT_TIMEOUT",
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
]);

export interface TranscriptionInput {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
  /** Names it should spell right. */
  terms: readonly string[];
}

export interface TranscriptionProvider {
  transcribeFile(
    input: TranscriptionInput,
  ): Promise<{ text: string; durationMs: number | null }>;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A failure that may pass. "unsent": Soniox certainly did nothing. "server":
 * it answered with an error. "unclear": the request may have been acted on.
 */
class Blip extends SpeechProviderError {
  readonly kind: "unsent" | "server" | "unclear";

  constructor(
    code: SpeechProviderErrorCode,
    message: string,
    kind: Blip["kind"],
  ) {
    super(code, message);
    this.kind = kind;
  }
}

const unreachable = (error: unknown) => {
  const { name, cause } = error as { name?: string; cause?: { code?: string } };
  const kind = NEVER_CONNECTED.has(cause?.code ?? "") ? "unsent" : "unclear";
  return name === "TimeoutError" || name === "AbortError"
    ? new Blip("timeout", "The speech service did not answer in time.", kind)
    : new Blip("network", "The speech service could not be reached.", kind);
};

export function createSonioxProvider(
  options: { apiKey: string; baseUrl: string },
  fetchImpl: typeof fetch = fetch,
  timing: { pollMs?: number; retryMs?: number; jobTimeoutMs?: number } = {},
): TranscriptionProvider {
  const base = options.baseUrl.replace(/\/+$/u, "");
  const pollMs = timing.pollMs ?? POLL_MS;
  const retryMs = timing.retryMs ?? RETRY_MS;
  const jobTimeoutMs = timing.jobTimeoutMs ?? JOB_TIMEOUT_MS;

  const failed = (code: SpeechProviderErrorCode, message: string) =>
    new SpeechProviderError(code, message);

  async function call(
    method: string,
    path: string,
    init: { body?: FormData | string; timeoutMs: number },
  ): Promise<Response> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          ...(typeof init.body === "string"
            ? { "content-type": "application/json" }
            : {}),
        },
        ...(init.body !== undefined ? { body: init.body } : {}),
        signal: AbortSignal.timeout(Math.max(1, init.timeoutMs)),
      });
    } catch (error) {
      throw unreachable(error);
    }
    if (response.ok) return response;
    if (response.status === 429) {
      throw new Blip("rate_limited", "Speech service is busy.", "unsent");
    }
    if (response.status >= 500) {
      throw new Blip(
        "unavailable",
        `Speech service error ${response.status}.`,
        response.status === 503 ? "unsent" : "server",
      );
    }
    // The key, the balance or the request: trying again changes nothing.
    throw failed(
      "rejected",
      `Speech service refused the request (${response.status}).`,
    );
  }

  async function json(response: Response): Promise<Record<string, unknown>> {
    // Cut off part way is the connection's fault; bad JSON is not.
    const text = await response.text().catch((error: unknown) => {
      throw unreachable(error);
    });
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      // Falls to the check below.
    }
    if (!body || typeof body !== "object") {
      throw failed("bad_response", "Unexpected answer.");
    }
    return body as Record<string, unknown>;
  }

  const idOf = (body: Record<string, unknown>) => {
    if (typeof body.id !== "string" || !body.id) {
      throw failed("bad_response", "Unexpected answer.");
    }
    return encodeURIComponent(body.id);
  };

  /**
   * Runs one step again while it fails in a way that `again` accepts, as long
   * as the job's time allows and no more than `retries` times.
   */
  async function retrying<T>(
    step: () => Promise<T>,
    again: (blip: Blip) => boolean,
    { retries = Infinity, deadline = Infinity } = {},
  ): Promise<T> {
    for (let tries = 0; ; tries += 1) {
      try {
        return await step();
      } catch (error) {
        if (
          !(error instanceof Blip) ||
          !again(error) ||
          tries >= retries ||
          deadline - Date.now() <= retryMs
        ) {
          throw error;
        }
        await pause(retryMs);
      }
    }
  }

  /**
   * Best effort, with one more try: a job still running (409) is left to
   * Soniox's own expiry. Never rejects.
   */
  async function remove(path: string) {
    await retrying(
      () => call("DELETE", path, { timeoutMs: CALL_TIMEOUT_MS }),
      () => true,
      { retries: 1 },
    ).catch(() => undefined);
  }

  return {
    async transcribeFile(input) {
      const deadline = Date.now() + jobTimeoutMs;
      const within = (most: number) => Math.min(most, deadline - Date.now());
      /** A look at something: any blip is worth asking again after. */
      const read = (path: string) =>
        retrying(
          async () =>
            json(
              await call("GET", path, {
                timeoutMs: within(CALL_TIMEOUT_MS),
              }),
            ),
          () => true,
          { deadline },
        );
      let fileId: string | null = null;
      let jobId: string | null = null;
      try {
        // Sent again only if it cannot have left a second copy behind,
        // or Soniox answered that it failed.
        fileId = await retrying(
          async () => {
            const form = new FormData();
            form.append(
              "file",
              new Blob([input.bytes as Uint8Array<ArrayBuffer>], {
                type: input.mimeType,
              }),
              input.fileName,
            );
            return idOf(
              await json(
                await call("POST", "/v1/files", {
                  body: form,
                  timeoutMs: within(UPLOAD_TIMEOUT_MS),
                }),
              ),
            );
          },
          (blip) => blip.kind !== "unclear",
          { retries: MAKE_RETRIES, deadline },
        );
        const file = decodeURIComponent(fileId);
        // Sent again only if it surely started no job.
        const created = await retrying(
          async () =>
            json(
              await call("POST", "/v1/transcriptions", {
                body: JSON.stringify({
                  model: MODEL,
                  file_id: file,
                  language_hints: LANGUAGE_HINTS,
                  context: { terms: input.terms },
                }),
                timeoutMs: within(CALL_TIMEOUT_MS),
              }),
            ),
          (blip) => blip.kind === "unsent",
          { retries: MAKE_RETRIES, deadline },
        );
        jobId = idOf(created);
        let job = created;
        // queued, processing, or anything new: keep waiting.
        while (job.status !== "completed") {
          if (job.status === "error" || job.status === "failed") {
            const reason =
              typeof job.error_type === "string" ? job.error_type : job.status;
            throw failed(
              "rejected",
              `Speech service could not transcribe (${reason}).`,
            );
          }
          if (deadline - Date.now() <= pollMs) {
            throw failed("timeout", "The transcription took too long.");
          }
          await pause(pollMs);
          job = await read(`/v1/transcriptions/${jobId}`);
        }
        const transcript = await read(`/v1/transcriptions/${jobId}/transcript`);
        if (typeof transcript.text !== "string") {
          throw failed("bad_response", "Unexpected answer.");
        }
        return {
          text: transcript.text.trim(),
          durationMs:
            typeof job.audio_duration_ms === "number"
              ? job.audio_duration_ms
              : null,
        };
      } finally {
        // Behind the answer: the words need not wait for the tidying up.
        void (async () => {
          if (jobId) await remove(`/v1/transcriptions/${jobId}`);
          if (fileId) await remove(`/v1/files/${fileId}`);
        })();
      }
    },
  };
}
