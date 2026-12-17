import { readDeviceTier } from "./deviceTier";

/**
 * At or below this many cores a second video pipeline costs the one on
 * screen: an older i3 or Ryzen laptop (4 threads) or a budget phone decoding
 * without a graphics card.
 */
const MAX_LEAN_CPU_CORES = 4;

interface ConnectionInfo {
  saveData?: boolean;
}

/**
 * Whether the device can run a second, hidden player (its own decoder and
 * memory) beside the lesson on screen: not one short of memory, nor one with
 * 4 cores or fewer. The link does not decide this: what the second player
 * plays was preloaded anyway, and it makes the switch to the next lesson
 * instant, which a slow link needs most (tested: without it a lesson
 * change on a dipping 4G link stalled 9 s instead of 3 s).
 */
export function canAffordSecondPlayer(): boolean {
  const tier = readDeviceTier();
  if (tier.lowMemory) return false;
  return !(tier.cpuCores !== null && tier.cpuCores <= MAX_LEAN_CPU_CORES);
}

/**
 * Whether this device and connection have room for a guess: a lesson
 * preloaded because the pointer rests on it in the course content list (on
 * a computer that happens all the time, mostly for lessons never opened).
 * It downloads the lesson's first segment beside the lesson on screen. (The
 * next lesson, preloaded in this one's last minute, is not a guess and comes
 * when this one's remainder is already buffered; it is left to Data Saver
 * alone.)
 *
 * Learners' stalls came mostly from 4-core, 8 GB laptops and 4 GB phones
 * (production's incident log, 13-15 Nov), where that work took processor
 * from the video being watched. On those it is not done.
 *
 * The browser's own rating of the link (`effectiveType`, `downlink`) is not
 * used: it is a guess from recent round trips and flips between "4g" and "3g"
 * within minutes on one and the same connection (a 16-core, 16 GB desktop read
 * "3g, 1.3 Mbps" and then "4g, 7.4 Mbps", 18 Dec 2026), and while it read
 * low the hover did nothing, so the click found nothing ready and the lesson
 * began behind a loader. The player's own bandwidth estimate is not used
 * either: it sat on its 300 kbps floor on that same fast connection (the
 * lesson on screen at 360p), the hover did nothing again, and the click found
 * a lesson that had to start from nothing (18 Dec 2026). What is preloaded is
 * one segment, so a slow link is no reason to skip it.
 *
 * No: Data Saver on, a low-memory device, or 4 cores or fewer.
 */
export function canAffordSpeculativePlayback(): boolean {
  if (typeof navigator === "undefined") return false;
  const connection = (navigator as Navigator & { connection?: ConnectionInfo })
    .connection;
  if (connection?.saveData === true) return false;
  return canAffordSecondPlayer();
}
