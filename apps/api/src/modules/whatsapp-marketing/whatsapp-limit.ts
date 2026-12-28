/**
 * Meta's daily limit on business-started messages is shared with sign-in
 * codes, so campaigns leave a reserve of it for codes.
 */
const TIER_LIMITS: Record<string, number | null> = {
  TIER_250: 250,
  TIER_2K: 2_000,
  TIER_10K: 10_000,
  TIER_100K: 100_000,
  TIER_UNLIMITED: null,
};

/** People a day; null is no limit. A tier we don't know counts as 250. */
export function tierLimit(tier: string | null | undefined): number | null {
  const limit = tier ? TIER_LIMITS[tier] : undefined;
  return limit === undefined ? 250 : limit;
}

/** Half the limit when the configured reserve is larger than all of it. */
export function codesReserve(limit: number | null, reserve: number): number {
  return limit !== null && reserve > limit ? Math.floor(limit / 2) : reserve;
}

/** Offers that may go out now; null is no limit. */
export function sendableNow(
  limit: number | null,
  reserve: number,
  usedLast24Hours: number,
): number | null {
  if (limit === null) return null;
  return Math.max(0, limit - codesReserve(limit, reserve) - usedLast24Hours);
}
