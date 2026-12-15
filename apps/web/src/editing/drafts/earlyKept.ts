import { stage } from "./draftWriter";
import type { EditorDraftsContextValue } from "./EditorDraftsProvider";
import { EARLIER_SUFFIX, tabId } from "./tabLock";
import { keptKey, NO_LESSON, type KeptRecord } from "./types";

let sittings = 0;

/** A number for one mounted editor; a later editor on the same page gets another. */
export const newSitting = () => (sittings += 1);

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
  record: Pick<KeptRecord, "path" | "label" | "value" | "base">,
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
    trail: [],
    updatedAt: Date.now(),
  });
  return key;
}
