import type { KeptRecord } from "./types";

/** JSON with object keys in order; `undefined` reads as `null`. */
function stable(value: unknown, trim = false): string {
  return JSON.stringify(value ?? null, (_key, inner: unknown) => {
    if (inner === undefined) return null;
    if (trim && typeof inner === "string") return inner.trim();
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

/** `sameValue` with text trimmed: an editor may add or drop outer blanks. */
export function sameTrimmed(a: unknown, b: unknown): boolean {
  return a === b || stable(a, true) === stable(b, true);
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
  // A record of nothing (written before "forget" removed records) has
  // nothing to put back: forget it as saved.
  if (record.value === undefined) return "saved";
  if (sameValue(server, record.value)) return "saved";
  if (sameValue(stamp, record.base)) return "clean";
  if (record.trail?.some((earlier) => sameValue(earlier, server))) return "own";
  return "clash";
}

/**
 * The newest record per path (`keep`), and the other closed tabs' copies of
 * it that say the same thing (`older`): those are safe to delete. A record
 * with a different value is another tab's own unsaved text; it is in
 * neither list, so it stays stored and comes up once the newest is dealt
 * with. The same record read twice (one key) is not a copy to delete.
 */
export function newestPerPath(records: readonly KeptRecord[]): {
  keep: KeptRecord[];
  older: KeptRecord[];
} {
  const newest = new Map<string, KeptRecord>();
  for (const record of records) {
    const current = newest.get(record.path);
    if (!current || record.updatedAt > current.updatedAt) {
      newest.set(record.path, record);
    }
  }
  const older = records.filter((record) => {
    const winner = newest.get(record.path);
    return (
      winner !== record &&
      winner?.key !== record.key &&
      sameValue(record.value, winner?.value)
    );
  });
  return { keep: [...newest.values()], older };
}
