import { cacheBroadcastsSettled } from "./registry.ts";

/** The longest an answer waits for the other processes to be told. */
const WAIT_LIMIT_MS = 500;
const READS = new Set(["GET", "HEAD", "OPTIONS"]);

function isStream(payload: unknown): boolean {
  const body = payload as { pipe?: unknown; getReader?: unknown } | null;
  return (
    typeof body?.pipe === "function" ||
    typeof body?.getReader === "function" ||
    payload instanceof Response
  );
}

/**
 * An `onSend` hook: a write is answered only after the other processes were
 * told what it changed. The page reads it back at once, maybe from a process
 * that still holds the old answer: after a second-step code, one still
 * saying the step is owed signs the person out.
 *
 * Never fails the request, and never waits for a publish being retried.
 */
export async function waitForCacheBroadcasts(
  request: { method: string },
  _reply: unknown,
  payload: unknown,
): Promise<unknown> {
  if (!READS.has(request.method) && !isStream(payload)) {
    await cacheBroadcastsSettled(WAIT_LIMIT_MS);
  }
  return payload;
}
