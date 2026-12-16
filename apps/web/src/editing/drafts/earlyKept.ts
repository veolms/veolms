import { stage } from "./draftWriter";
import type { EditorDraftsContextValue } from "./EditorDraftsProvider";
import { extendTrail, sameValue } from "./restoreDecision";
import { EARLIER_SUFFIX, tabId } from "./tabLock";
import { keptKey, NO_LESSON, type KeptRecord } from "./types";

let sittings = 0;

/** A number for one mounted editor; a later editor on the same page gets another. */
export const newSitting = () => (sittings += 1);

/** A value typed before kept work was read, and the earlier values it held. */
export interface EarlyTrail {
  last: unknown;
  trail: unknown[];
}

/**
 * `entry` once the value is `value`: what it showed before joins the trail
 * (as `useKeptValue` does for a staged record), so a reload that finds a
 * value this typing already saved reads it as its own, not someone else's.
 */
export function moveEarlyTrail(
  entry: EarlyTrail | undefined,
  value: unknown,
): EarlyTrail {
  if (!entry) return { last: value, trail: [] };
  if (sameValue(entry.last, value)) return entry;
  return { last: value, trail: extendTrail(entry.trail, entry.last) };
}

/**
 * Keeps a value typed before the page's kept work was read. `useKeptValue`
 * cannot stage it then: an older record under this tab's key must be seen
 * first. It goes under a key of its own for this sitting (a second capture in
 * the sitting replaces it, a later sitting's never does), so it overwrites no
 * older work, and the next visit offers it. Returns the key.
 */
export function keepEarly(
  page: Pick<EditorDraftsContextValue, "userId" | "courseId" | "lessonId">,
  sitting: number,
  record: Pick<KeptRecord, "path" | "label" | "value" | "base" | "trail">,
): string {
  const owner = `${tabId}${EARLIER_SUFFIX}`;
  const lessonId = page.lessonId ?? NO_LESSON;
  const key = `${keptKey(page.userId, page.courseId, lessonId, record.path, owner)}|${sitting}`;
  stage({
    ...record,
    key,
    userId: page.userId,
    courseId: page.courseId,
    lessonId,
    tabId: owner,
    trail: record.trail ?? [],
    updatedAt: Date.now(),
  });
  return key;
}
