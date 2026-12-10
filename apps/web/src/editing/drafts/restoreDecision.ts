import type { KeptRecord } from "./types";

/** JSON with object keys in order; `undefined` reads as `null`. */
function stable(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, inner: unknown) => {
    if (inner === undefined) return null;
    if (inner && typeof inner === "object" && !Array.isArray(inner)) {
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(inner).sort()) {
        const field = (inner as Record<string, unknown>)[key];
        // A missing key and one set to undefined or null are the same.
        if (field !== undefined && field !== null) sorted[key] = field;
      }
      return sorted;
    }
    return inner;
  });
}

/** The same value, whatever the key order; undefined, null and missing match. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  return stable(a) === stable(b);
}

export type RestoreOutcome = "saved" | "clean" | "own" | "clash";

/** How many earlier values a record keeps, and how large each may be. */
const TRAIL_LENGTH = 6;
const TRAIL_ENTRY_CHARS = 64_000;

/**
 * The trail after a record moves on from `previous`: the earlier values,
 * oldest first, without repeats; large values are not kept.
 */
export function extendTrail(
  trail: readonly unknown[] | undefined,
  previous: unknown,
): unknown[] {
  const kept = (trail ?? []).filter((entry) => !sameValue(entry, previous));
  if (previous === undefined) return kept;
  if (stable(previous).length > TRAIL_ENTRY_CHARS) return kept;
  return [...kept, previous].slice(-TRAIL_LENGTH);
}

/**
 * What to do with a kept record now that the server's value is known:
 * - `saved`: the server already has it (the save went through).
 * - `clean`: nobody changed it since; put it back on screen.
 * - `own`: the server has an earlier value of this same typing (its own
 *   automatic save landed after the tab went); put it back like `clean`.
 * - `clash`: someone saved it since; offer it, never apply it alone.
 */
export function decideRestore(
  record: Pick<KeptRecord, "value" | "base" | "trail">,
  server: unknown,
  stamp: unknown,
): RestoreOutcome {
  if (sameValue(server, record.value)) return "saved";
  if (sameValue(stamp, record.base)) return "clean";
  if (record.trail?.some((earlier) => sameValue(earlier, server))) return "own";
  return "clash";
}

/** The newest record per path; the rest are older copies from closed tabs. */
export function newestPerPath(records: readonly KeptRecord[]): {
  keep: KeptRecord[];
  older: KeptRecord[];
} {
  const newest = new Map<string, KeptRecord>();
  const older: KeptRecord[] = [];
  for (const record of records) {
    const current = newest.get(record.path);
    if (!current) {
      newest.set(record.path, record);
    } else if (record.updatedAt > current.updatedAt) {
      older.push(current);
      newest.set(record.path, record);
    } else {
      older.push(record);
    }
  }
  return { keep: [...newest.values()], older };
}
