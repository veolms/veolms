import type { FastifyInstance } from "fastify";

import { AppError } from "./errors.ts";

/** How deep a body is searched; deeper bodies are refused by the schemas. */
const MAX_DEPTH = 32;

/**
 * Whether any string in `value` (a string, or one inside an object or array)
 * holds a null character. Buffers and other non-plain values (uploads, raw
 * bodies) are not looked into.
 */
export function containsNullCharacter(value: unknown, depth = 0): boolean {
  if (typeof value === "string") return value.includes("\u0000");
  if (value === null || typeof value !== "object" || depth > MAX_DEPTH) {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsNullCharacter(item, depth + 1));
  }
  // Raw bytes and streams (uploads, licences) are not text. Plain objects
  // are looked into whatever their prototype: Fastify parses the query
  // into one whose prototype is not Object.prototype.
  if (
    ArrayBuffer.isView(value) ||
    value instanceof ArrayBuffer ||
    typeof (value as { pipe?: unknown }).pipe === "function"
  ) {
    return false;
  }
  for (const [key, item] of Object.entries(value)) {
    if (key.includes("\u0000") || containsNullCharacter(item, depth + 1)) {
      return true;
    }
  }
  return false;
}

/**
 * Refuses, with 400, a request whose path parameters, query or body hold a
 * null character. Postgres cannot store one in text, so such a value used to
 * reach the database and fail there with a 500 (95 inputs, 13 of them open
 * to visitors), filling the error log and hiding real errors.
 *
 * A body kept as raw bytes for a signature (payment webhooks, `rawBody`) is
 * left alone: it is checked against its signature, not stored as text.
 */
export function registerNullCharacterGuard(app: FastifyInstance): void {
  app.addHook("preValidation", async (request) => {
    const keepsRawBody =
      (request as { rawBody?: unknown }).rawBody !== undefined;
    if (
      containsNullCharacter(request.params) ||
      containsNullCharacter(request.query) ||
      (!keepsRawBody && containsNullCharacter(request.body))
    ) {
      throw new AppError(
        400,
        "INVALID_CHARACTERS",
        "The request contains a character that is not allowed.",
      );
    }
  });
}
