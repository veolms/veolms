/** A response this big is a video segment, not a manifest or a key. */
const MEASURED_SEGMENT_MIN_BYTES = 100_000;

/**
 * The speed recent segment downloads showed (bits per second, latency
 * included), from the browser's own timing of them; null with too few.
 * Shaka's estimate runs far below the link: a lesson whose 1.3 MB 1080p
 * segments arrived in 0.9s was estimated at under 1 Mbps.
 *
 * `networkOnly` leaves out pieces the browser had kept: those come in no time,
 * whatever the line.
 */
export function measuredSegmentBandwidth(networkOnly = false): number | null {
  if (typeof performance === "undefined") return null;
  const speeds: number[] = [];
  const entries = performance.getEntriesByType(
    "resource",
  ) as PerformanceResourceTiming[];
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (!/\.(?:m4s|ts|mp4)(?:[?#]|$)/u.test(entry.name)) continue;
    if (entry.encodedBodySize < MEASURED_SEGMENT_MIN_BYTES) continue;
    if (networkOnly && entry.transferSize < entry.encodedBodySize) continue;
    const seconds =
      (entry.responseEnd - (entry.requestStart || entry.startTime)) / 1000;
    if (seconds > 0) speeds.push((entry.encodedBodySize * 8) / seconds);
    if (speeds.length === 6) break;
  }
  if (speeds.length < 2) return null;
  speeds.sort((left, right) => left - right);
  return speeds[Math.floor(speeds.length / 2)]!;
}
