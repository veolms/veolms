import type { FastifyBaseLogger } from "fastify";

/** The `name` of the error of a read given up because no answer came. */
export const NO_ANSWER = "NoAnswer";

/** The same cause is logged again after this long, so a lasting one shows. */
const REPEAT_AFTER_MS = 60 * 60 * 1000;

/** An error's name or code, unless it could hold an address or a key. */
function safeErrorName(name: unknown): string {
  return typeof name === "string" && /^\w{1,64}$/u.test(name)
    ? name
    : "unknown";
}

/** Which of the lesson start's optional files, and where it is kept. */
export interface PlaybackFile {
  file: "playlist" | "storyboard index";
  storage: "first" | "second";
}

/**
 * Says why a lesson start went out without its playlist or storyboard. These
 * run for every start, so each cause is logged once an hour, with the first
 * video it was seen on. Never logs an error's message, a key or an address:
 * they can hold signed links and access keys. Never throws, as the lesson
 * start must not fail over a log line.
 */
export function createPlaybackFileLog() {
  const loggedAt = new Map<string, number>();

  function isDue(cause: object): boolean {
    const key = JSON.stringify(cause);
    const last = loggedAt.get(key);
    if (last !== undefined && Date.now() - last < REPEAT_AFTER_MS) return false;
    loggedAt.set(key, Date.now());
    return true;
  }

  /** A read that storage refused or did not answer. */
  function readFailed(
    logger: FastifyBaseLogger | undefined,
    file: PlaybackFile,
    mediaId: string,
    error: unknown,
  ): void {
    if (!logger) return;
    try {
      const { name, code, $metadata } = (error ?? {}) as {
        name?: unknown;
        code?: unknown;
        $metadata?: { httpStatusCode?: number };
      };
      const statusCode = $metadata?.httpStatusCode;
      const cause = {
        ...file,
        errorName: safeErrorName(code ?? name),
        statusCode,
      };
      if (!isDue(cause)) return;
      logger.warn(
        { ...cause, mediaId },
        statusCode === 401 || statusCode === 403
          ? "Lesson start file not read: not allowed by the storage."
          : name === NO_ANSWER
            ? "Lesson start file not read: the storage did not answer."
            : statusCode === undefined
              ? "Lesson start file not read: the storage could not be reached."
              : "Lesson start file not read: the storage answered with an error.",
      );
    } catch {
      // Only the log line is lost.
    }
  }

  /** Nothing failed, the file was left out for `reason`. */
  function leftOut(
    logger: FastifyBaseLogger | undefined,
    file: PlaybackFile,
    mediaId: string,
    reason: string,
  ): void {
    try {
      const cause = { ...file, reason };
      if (!logger || !isDue(cause)) return;
      logger.info({ ...cause, mediaId }, "Lesson start file left out.");
    } catch {
      // Only the log line is lost.
    }
  }

  return { readFailed, leftOut };
}
