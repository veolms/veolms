import {
  playerSwitchSettings,
  type PlayerSwitch,
} from "@veolms/contracts/player-switches";
import type { VideoStreamingConfiguration } from "@veolms/video-player";

/**
 * The player changes the API has turned off, as it last said: in a video's
 * start answer or in the answer to a progress batch. Every video loaded from
 * then on takes them; the one playing does not (`areVideoSourcesLoadEquivalent`).
 * Kept in the tab, as a reload can start from an older kept start answer.
 */
const STORAGE_KEY = "veolms-player-switches-off";

let newest: readonly string[] | undefined;

function readKept(): readonly string[] {
  try {
    const kept: unknown = JSON.parse(
      globalThis.sessionStorage?.getItem(STORAGE_KEY) ?? "[]",
    );
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
}

/** Takes the list of an answer the server gave just now, never a kept copy's. */
export function notePlayerSwitchesOff(off: readonly string[] = []): void {
  newest = off;
  try {
    globalThis.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(off));
  } catch {
    // Storage is blocked or full: known to this page only.
  }
}

/**
 * The settings for the next video loaded. Typed so that a switch the player
 * has no setting for does not compile.
 */
export function currentPlayerSwitches(): Pick<
  VideoStreamingConfiguration,
  PlayerSwitch
> {
  return playerSwitchSettings((newest ??= readKept()));
}
