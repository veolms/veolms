import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";

import type { WebhookFailure } from "@veolms/contracts";

import {
  checkedLookup,
  hostOf,
  type AddressCheck,
} from "../../lib/public-address.ts";

/**
 * One request to a receiver. It never follows a redirect, connects only to
 * an address that was checked, keeps no connection open, and reads no more
 * than the start of the answer. The whole of it, from the name lookup to a
 * receiver that sends a byte a second, takes 15 seconds at most.
 */

export const REQUEST_TIMEOUT_MS = 15_000;
const HEADERS_MAX_BYTES = 16 * 1024;
const ANSWER_MAX_BYTES = 2 * 1024;
const RETRY_AFTER_MAX_SECONDS = 24 * 3600;

export interface WebhookAnswer {
  startedAt: Date;
  durationMs: number;
  /** Null when no answer came. */
  status: number | null;
  /** Null when it was delivered. */
  failure: WebhookFailure | null;
  text: string | null;
  retryAfterSeconds: number;
}

/**
 * Sends `body` exactly as it is. Resolves whatever happens, except when
 * `stop` cuts it off: then nothing is known, and it rejects.
 */
export async function sendWebhookRequest(input: {
  url: URL;
  body: string;
  headers: Record<string, string>;
  check: AddressCheck;
  stop?: AbortSignal;
  timeoutMs?: number;
}): Promise<WebhookAnswer> {
  const startedAt = new Date();
  const start = performance.now();
  const finish = (
    answer: Partial<Omit<WebhookAnswer, "startedAt" | "durationMs">>,
  ): WebhookAnswer => ({
    startedAt,
    durationMs: Math.round(performance.now() - start),
    status: null,
    failure: null,
    text: null,
    retryAfterSeconds: 0,
    ...answer,
  });
  const host = hostOf(input.url);
  // A name is checked by the lookup; an address is never looked up.
  if (isIP(host) && input.check.isBlocked(host)) {
    return finish({ failure: "blocked_address" });
  }
  const timeout = AbortSignal.timeout(input.timeoutMs ?? REQUEST_TIMEOUT_MS);
  const signal = input.stop ? AbortSignal.any([timeout, input.stop]) : timeout;
  try {
    const answer = await request(input, signal);
    return finish({
      ...answer,
      failure: failureOfStatus(answer.status),
    });
  } catch (error) {
    input.stop?.throwIfAborted();
    return finish({
      failure: timeout.aborted ? "timeout" : failureOfError(error),
    });
  }
}

function request(
  input: {
    url: URL;
    body: string;
    headers: Record<string, string>;
    check: AddressCheck;
  },
  signal: AbortSignal,
): Promise<{ status: number; text: string; retryAfterSeconds: number }> {
  return new Promise((resolve, reject) => {
    const client = input.url.protocol === "http:" ? http : https;
    const outgoing = client.request(
      input.url,
      {
        method: "POST",
        headers: {
          ...input.headers,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(input.body),
          "accept-encoding": "identity",
          connection: "close",
        },
        agent: false,
        lookup: checkedLookup(input.check),
        maxHeaderSize: HEADERS_MAX_BYTES,
        signal,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        // Once there is a status it counts, whatever becomes of the rest.
        const done = () => {
          response.destroy();
          resolve({
            status: response.statusCode!,
            text: Buffer.concat(chunks)
              .subarray(0, ANSWER_MAX_BYTES)
              .toString("utf8")
              // PostgreSQL text cannot hold it.
              .replaceAll("\0", ""),
            retryAfterSeconds: readRetryAfter(response.headers["retry-after"]),
          });
        };
        response.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          if (size >= ANSWER_MAX_BYTES) done();
        });
        response.on("end", done);
        response.on("error", done);
        response.on("close", done);
        outgoing.off("error", reject).on("error", done);
      },
    );
    outgoing.on("error", reject);
    outgoing.end(input.body);
  });
}

function failureOfStatus(status: number): WebhookFailure | null {
  if (status >= 200 && status < 300) return null;
  return status >= 300 && status < 400 ? "redirect" : "status";
}

const CERTIFICATE_ERRORS = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "HOSTNAME_MISMATCH",
  "INVALID_CA",
  "INVALID_PURPOSE",
]);

export function failureOfError(error: unknown): WebhookFailure {
  const { code = "", message = "" } = error as {
    code?: string;
    message?: string;
  };
  if (message === "Blocked address") return "blocked_address";
  if (code === "ENOTFOUND") return "unknown_host";
  if (code.startsWith("CERT_") || CERTIFICATE_ERRORS.has(code)) {
    return "certificate";
  }
  return code === "ETIMEDOUT" ? "timeout" : "connection";
}

/** Seconds, or a date; 0 when there is none that can be read. */
export function readRetryAfter(
  value: string | undefined,
  now = Date.now(),
): number {
  if (!value) return 0;
  const seconds = /^\d+$/u.test(value.trim())
    ? Number(value)
    : (Date.parse(value) - now) / 1000;
  return seconds > 0
    ? Math.min(Math.ceil(seconds), RETRY_AFTER_MAX_SECONDS)
    : 0;
}
