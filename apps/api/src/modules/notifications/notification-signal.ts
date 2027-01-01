import type { CodingCheckedEvent } from "@veolms/contracts";

/**
 * "These users' notifications changed", told to every API process over
 * Postgres LISTEN/NOTIFY (the same way the cache bus keeps caches in step).
 * Each process that holds open notification streams listens on this channel
 * (notification-stream.ts) and tells the matching browsers to refetch.
 *
 * Only user ids travel: the browser asks the REST endpoints for the actual
 * notifications, so nothing private passes through the channel and nothing
 * is lost if a message is — a stream that reconnects simply refetches.
 *
 * Published by notifications.repository.ts (publishSignal) through the
 * service's signalUsersChanged, always after the change has committed: a
 * browser told earlier would refetch and miss it.
 */
export const NOTIFICATION_SIGNAL_CHANNEL = "veolms_notifications";

/** NOTIFY payloads are limited to 8000 bytes; ids are split below this. */
const MAX_PAYLOAD_BYTES = 7_500;

interface NotificationSignalMessage {
  /** Format version. */
  v: 1;
  /** The users whose notifications changed. */
  u: string[];
}

/** One NOTIFY payload per chunk of user ids that fits the limit. */
export function encodeNotificationSignal(userIds: readonly string[]): string[] {
  const payloads: string[] = [];
  const encode = (ids: string[]) =>
    JSON.stringify({ v: 1, u: ids } satisfies NotificationSignalMessage);
  let chunk: string[] = [];
  for (const userId of new Set(userIds)) {
    if (Buffer.byteLength(encode([...chunk, userId])) > MAX_PAYLOAD_BYTES) {
      if (chunk.length > 0) payloads.push(encode(chunk));
      chunk = [];
    }
    chunk.push(userId);
  }
  if (chunk.length > 0) payloads.push(encode(chunk));
  return payloads;
}

/** The user ids in a payload, or null when it is not one of ours. */
export function decodeNotificationSignal(
  payload: string | undefined,
): string[] | null {
  if (!payload) return null;
  try {
    const message = JSON.parse(payload) as Partial<NotificationSignalMessage>;
    if (
      message.v === 1 &&
      Array.isArray(message.u) &&
      message.u.every((id) => typeof id === "string")
    ) {
      return message.u;
    }
  } catch {
    // Not ours, or corrupted: ignored.
  }
  return null;
}

/**
 * "This learner's progress in this course moved", for the VS Code
 * extension's tree: sent when a lesson is finished or a quiz is submitted.
 * A second channel, because the signal above only means "refetch your
 * notifications". One learner and one course travel (nothing private).
 */
export const LEARNING_SIGNAL_CHANNEL = "veolms_learning";

export function encodeLearningSignal(userId: string, courseId: string): string {
  return JSON.stringify({ v: 1, u: userId, c: courseId });
}

/** The learner and course in a payload, or null when it is not one of ours. */
export function decodeLearningSignal(
  payload: string | undefined,
): { userId: string; courseId: string } | null {
  if (!payload) return null;
  try {
    const message = JSON.parse(payload) as {
      v?: unknown;
      u?: unknown;
      c?: unknown;
    };
    if (
      message.v === 1 &&
      typeof message.u === "string" &&
      typeof message.c === "string"
    ) {
      return { userId: message.u, courseId: message.c };
    }
  } catch {
    // Not ours, or corrupted: ignored.
  }
  return null;
}

/**
 * "The server finished checking this learner's lab attempt", for their open
 * extension window and website. Only ids travel (u = learner, a = assignment,
 * s = submission, t = attempt, null when none).
 */
export const CODING_SIGNAL_CHANNEL = "veolms_coding";

export function encodeCodingSignal(
  userId: string,
  event: CodingCheckedEvent,
): string {
  return JSON.stringify({
    v: 1,
    u: userId,
    a: event.assignmentId,
    s: event.submissionId,
    t: event.attemptId,
  });
}

/** The learner and event in a payload, or null when it is not one of ours. */
export function decodeCodingSignal(
  payload: string | undefined,
): { userId: string; event: CodingCheckedEvent } | null {
  if (!payload || Buffer.byteLength(payload) > MAX_PAYLOAD_BYTES) return null;
  try {
    const message = JSON.parse(payload) as {
      v?: unknown;
      u?: unknown;
      a?: unknown;
      s?: unknown;
      t?: unknown;
    };
    if (
      message.v === 1 &&
      typeof message.u === "string" &&
      typeof message.a === "string" &&
      typeof message.s === "string" &&
      (message.t === null || typeof message.t === "string")
    ) {
      return {
        userId: message.u,
        event: {
          assignmentId: message.a,
          submissionId: message.s,
          attemptId: message.t,
        },
      };
    }
  } catch {
    // Not ours, or corrupted: ignored.
  }
  return null;
}
