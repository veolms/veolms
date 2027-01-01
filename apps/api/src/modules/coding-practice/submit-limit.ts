import { AppError } from "../../lib/errors.ts";

/**
 * Over the submit limit, the answer says when the next one is taken: the page
 * keeps the learner's code, tells them the time, and sends it then.
 */
export const submitLimit = {
  errorResponseBuilder: (_request: unknown, { ttl }: { ttl: number }) =>
    new AppError(
      429,
      "RATE_LIMIT_EXCEEDED",
      "You sent many answers in a short time. Wait a little, then submit again.",
      undefined,
      { retryAfterSeconds: Math.ceil(ttl / 1000) },
    ),
};
