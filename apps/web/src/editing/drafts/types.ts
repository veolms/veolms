/**
 * One value typed or changed in an editor and not yet saved, as it is kept
 * on this computer. One record per field and per tab: two tabs never write
 * over each other's kept text.
 */
export interface KeptRecord {
  /** `<userId>|<courseId>|<lessonId or ->|<path>|<tabId>` */
  key: string;
  userId: string;
  /** The course's id, or `"new"` before the course exists. */
  courseId: string;
  /** The lesson's id, or `"-"` for a value of the course itself. */
  lessonId: string;
  /** Which value: `lesson.description`, `quiz:<id>.rules`, `notes.doc`... */
  path: string;
  /** The tab that wrote it (see `tabLock`). */
  tabId: string;
  /** Words for the owner: "Description", "Question 3". */
  label: string;
  /** What was on screen. */
  value: unknown;
  /**
   * What the server had when the first unsaved change was made (or its
   * stamp, such as the notes' `updatedAt`): tells a clean restore from one
   * someone else has saved over since.
   */
  base: unknown;
  /**
   * Earlier values this record held since `base`, oldest first (a few at
   * most). A server value found here was saved by this person's own typing
   * (an automatic save the reload cut short), not by someone else.
   */
  trail?: unknown[];
  /** When it was last written (ms since 1970). */
  updatedAt: number;
}

/**
 * The tab part of the key of a copy set aside because the person typed over
 * it: one per field and person, replaced by the next. The copy's `tabId`
 * stays the tab that set it aside, plus `EARLIER_SUFFIX` (see `tabLock`).
 */
export const EARLIER_TAB = "earlier";

/** The key of a field's set-aside copy. */
export const earlierKey = (
  userId: string,
  courseId: string,
  lessonId: string | null,
  path: string,
): string => keptKey(userId, courseId, lessonId, path, EARLIER_TAB);

/** No lesson: the record is a value of the course itself. */
export const NO_LESSON = "-";

/** The course page before the course exists. */
export const NEW_COURSE = "new";

export function keptKey(
  userId: string,
  courseId: string,
  lessonId: string | null,
  path: string,
  tabId: string,
): string {
  return [userId, courseId, lessonId ?? NO_LESSON, path, tabId].join("|");
}

/** The tab id of records moved from an older kind of browser draft. */
export const LEGACY_TAB = "legacy";

/**
 * The base of a moved older draft: it said which version it started from,
 * not what the server had, so it never counts as clean.
 */
export const LEGACY_BASE = { legacyDraft: true } as const;
