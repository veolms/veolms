import { useMemo } from "react";
import { slotOf, useEditorDrafts } from "./EditorDraftsProvider";
import { NO_LESSON, type KeptRecord } from "./types";

/**
 * Kept records under a path prefix not yet put on screen: an editor that
 * picks which item to open (a quiz question) asks for them.
 */
export function useKeptRecords(
  prefix: string,
  lessonId?: string | null,
): KeptRecord[] {
  const drafts = useEditorDrafts();
  const pending = drafts?.pending;
  const slotPrefix = slotOf(lessonId ?? drafts?.lessonId ?? NO_LESSON, prefix);
  return useMemo(
    () =>
      pending
        ? [...pending.entries()]
            .filter(([slot]) => slot.startsWith(slotPrefix))
            .map(([, record]) => record)
            .sort((a, b) => b.updatedAt - a.updatedAt)
        : [],
    [pending, slotPrefix],
  );
}

/**
 * Which parts of the page hold kept work not yet on screen, from each
 * part's path prefix: `{ "notes.": "notes", "quiz:": "quiz" }`.
 */
export function pendingPartsOf<P extends string>(
  pending: ReadonlyMap<string, KeptRecord>,
  prefixes: Readonly<Record<string, P>>,
): Set<P> {
  const parts = new Set<P>();
  for (const record of pending.values()) {
    for (const [prefix, part] of Object.entries(prefixes)) {
      if (record.path.startsWith(prefix)) parts.add(part);
    }
  }
  return parts;
}
