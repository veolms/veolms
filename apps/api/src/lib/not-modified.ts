import { createHash } from "node:crypto";

import type { FastifyReply, FastifyRequest } from "fastify";

/**
 * A route's `onSend` hook for a GET the VS Code extension asks again and
 * again. The answer is tagged with a hash of its body; a caller that sends
 * the tag back gets 304 and no body. The route's checks and handler have
 * already run, so only bytes are saved.
 */
export async function answerNotModified(
  request: FastifyRequest,
  reply: FastifyReply,
  payload: unknown,
) {
  if (reply.statusCode !== 200 || typeof payload !== "string") return payload;
  const hash = createHash("sha256").update(payload).digest("base64url");
  // Weak: the same answer goes out compressed or not.
  reply.header("ETag", `W/"${hash}"`);
  // The hash inside, not the whole tag: a proxy may add W/ or -gzip to it.
  if (!request.headers["if-none-match"]?.includes(hash)) return payload;
  reply.code(304);
  return null;
}
