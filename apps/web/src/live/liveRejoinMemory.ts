/**
 * Remembers, for this tab only, that the person was on a call. A reload
 * (Chrome reloads the page after its site settings change, e.g. allowing
 * the camera) then brings them straight back in instead of to the lobby.
 */
const KEY = "veo-live-on-call";
/** Older than this, the reload is a fresh visit: show the lobby. */
const FRESH_MS = 10 * 60_000;

interface Memory {
  sessionId: string;
  microphone: boolean;
  camera: boolean;
  at: number;
}

export function rememberOnCall(
  sessionId: string,
  wants: { microphone: boolean; camera: boolean },
): void {
  try {
    const memory: Memory = { sessionId, ...wants, at: Date.now() };
    window.sessionStorage.setItem(KEY, JSON.stringify(memory));
  } catch {
    // Storage off: a reload shows the lobby, as before.
  }
}

export function forgetOnCall(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing kept.
  }
}

/** Mic and camera as they were, when this tab was just on this call. */
export function recallOnCall(
  sessionId: string,
): { microphone: boolean; camera: boolean } | null {
  try {
    const memory = JSON.parse(
      window.sessionStorage.getItem(KEY) ?? "null",
    ) as Memory | null;
    if (
      !memory ||
      memory.sessionId !== sessionId ||
      Date.now() - memory.at > FRESH_MS
    ) {
      return null;
    }
    return { microphone: memory.microphone, camera: memory.camera };
  } catch {
    return null;
  }
}
