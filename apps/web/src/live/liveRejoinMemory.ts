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

const DEVICE_KEY = "veo-live-device";
let pageDevice: Promise<string> | null = null;

/**
 * This tab's own name on a call, so the same person on a second device (or
 * tab) joins beside this one instead of replacing it. Kept for the tab: a
 * reload takes back its own place at once.
 */
export function liveDeviceId(): Promise<string> {
  pageDevice ??= claimDeviceName();
  return pageDevice;
}

async function claimDeviceName(): Promise<string> {
  let kept: string | null = null;
  try {
    kept = window.sessionStorage.getItem(DEVICE_KEY);
  } catch {
    // Storage off: the name lasts as long as the page.
  }
  // A duplicated tab starts with a copy of this storage: the kept name is
  // this tab's only while no other page holds it. Asked twice, as the page
  // before a reload may still be letting go.
  let mine = kept !== null && (await holdName(kept));
  if (kept !== null && !mine) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    mine = await holdName(kept);
  }
  if (mine) return kept!;
  const made = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  await holdName(made);
  try {
    window.sessionStorage.setItem(DEVICE_KEY, made);
  } catch {
    // As above.
  }
  return made;
}

/** Holds the name for as long as the page lasts; false if another has it. */
function holdName(name: string): Promise<boolean> {
  const locks = navigator.locks;
  if (!locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    locks
      .request(`${DEVICE_KEY}:${name}`, { ifAvailable: true }, (lock) => {
        resolve(lock !== null);
        // Never settled: the browser lets go when the page goes.
        return lock ? new Promise<never>(() => {}) : undefined;
      })
      .catch(() => resolve(true));
  });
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
