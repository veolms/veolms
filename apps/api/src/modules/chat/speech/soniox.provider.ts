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
const RETRY_MS = 400;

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

export function createSonioxProvider(
  options: { apiKey: string; baseUrl: string },
  fetchImpl: typeof fetch = fetch,
  timing: { pollMs?: number; jobTimeoutMs?: number } = {},
): TranscriptionProvider {
  const base = options.baseUrl.replace(/\/+$/u, "");
  const pollMs = timing.pollMs ?? POLL_MS;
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
      const name = (error as { name?: string }).name;
      throw name === "TimeoutError" || name === "AbortError"
        ? failed("timeout", "The speech service did not answer in time.")
        : failed("network", "The speech service could not be reached.");
    }
    if (response.ok) return response;
    if (response.status === 429) {
      throw failed("rate_limited", "Speech service is busy.");
    }
    if (response.status >= 500) {
      throw failed("unavailable", `Speech service error ${response.status}.`);
    }
    // The key, the balance or the request: trying again changes nothing.
    throw failed(
      "rejected",
      `Speech service refused the request (${response.status}).`,
    );
  }

  async function json(response: Response): Promise<Record<string, unknown>> {
    const body = (await response.json().catch(() => null)) as unknown;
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

  async function upload(input: TranscriptionInput, timeoutMs: number) {
    const once = async () => {
      const form = new FormData();
      form.append(
        "file",
        new Blob([input.bytes as Uint8Array<ArrayBuffer>], {
          type: input.mimeType,
        }),
        input.fileName,
      );
      return idOf(
        await json(await call("POST", "/v1/files", { body: form, timeoutMs })),
      );
    };
    try {
      return await once();
    } catch (error) {
      // One retry for a blip; not for a refusal.
      if (
        error instanceof SpeechProviderError &&
        ["network", "rate_limited", "unavailable"].includes(error.code)
      ) {
        await pause(RETRY_MS);
        return await once();
      }
      throw error;
    }
  }

  /** Best effort: a job still running (409) is left to Soniox's own expiry. */
  async function remove(path: string) {
    await call("DELETE", path, { timeoutMs: CALL_TIMEOUT_MS }).catch(
      () => undefined,
    );
  }

  return {
    async transcribeFile(input) {
      const deadline = Date.now() + jobTimeoutMs;
      const within = (most: number) => Math.min(most, deadline - Date.now());
      let fileId: string | null = null;
      let jobId: string | null = null;
      try {
        fileId = await upload(input, within(UPLOAD_TIMEOUT_MS));
        const created = await json(
          await call("POST", "/v1/transcriptions", {
            body: JSON.stringify({
              model: MODEL,
              file_id: decodeURIComponent(fileId),
              language_hints: LANGUAGE_HINTS,
              context: { terms: input.terms },
            }),
            timeoutMs: within(CALL_TIMEOUT_MS),
          }),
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
          job = await json(
            await call("GET", `/v1/transcriptions/${jobId}`, {
              timeoutMs: within(CALL_TIMEOUT_MS),
            }),
          );
        }
        const transcript = await json(
          await call("GET", `/v1/transcriptions/${jobId}/transcript`, {
            timeoutMs: within(CALL_TIMEOUT_MS),
          }),
        );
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
        if (jobId) await remove(`/v1/transcriptions/${jobId}`);
        if (fileId) await remove(`/v1/files/${fileId}`);
      }
    },
  };
}
