import {
  keptKey,
  LEGACY_BASE,
  LEGACY_TAB,
  type KeptRecord,
} from "../../editing/drafts";

const LESSON_EDITOR_DRAFT_STORAGE_PREFIX = "veolms:lesson-editor-draft:";

/** The card's key; the Edit lesson page kept its own under this plus ":page". */
export function getLessonEditorDraftStorageKey(
  courseId: string | null,
  lessonId: string,
): string {
  return `${LESSON_EDITOR_DRAFT_STORAGE_PREFIX}${courseId || "new-course"}:${lessonId}`;
}

/** The fields the card kept in localStorage, and where each is kept now. */
const CARD_FIELDS = [
  ["title", "lesson.title", "Lesson title"],
  ["description", "lesson.description", "Description"],
  ["contentType", "lesson.contentType", "Content kind"],
  ["isPublished", "lesson.isPublished", "Published"],
  ["isPreview", "lesson.isPreview", "Free preview"],
] as const;

/**
 * The drafts the curriculum's lesson card kept in localStorage before
 * unsaved work was kept in IndexedDB: moved once into kept records
 * (offered, never applied silently) and removed there. One lesson's, or
 * every lesson's of the course.
 */
export function moveLegacyCardDrafts(
  userId: string,
  courseId: string,
  lessonId?: string,
): KeptRecord[] {
  if (typeof window === "undefined") return [];
  const prefix = `${LESSON_EDITOR_DRAFT_STORAGE_PREFIX}${courseId}:`;
  const records: KeptRecord[] = [];
  try {
    const keys: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(prefix) || key.endsWith(":page")) continue;
      if (lessonId && key !== prefix + lessonId) continue;
      keys.push(key);
    }
    for (const key of keys) {
      const raw = window.localStorage.getItem(key);
      window.localStorage.removeItem(key);
      if (!raw) continue;
      const lesson = key.slice(prefix.length);
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const updatedAt =
        typeof parsed.savedAt === "number" ? parsed.savedAt : Date.now();
      for (const [field, path, label] of CARD_FIELDS) {
        if (parsed[field] === undefined) continue;
        records.push({
          key: keptKey(userId, courseId, lesson, path, LEGACY_TAB),
          userId,
          courseId,
          lessonId: lesson,
          path,
          tabId: LEGACY_TAB,
          label,
          value: parsed[field],
          base: LEGACY_BASE,
          updatedAt,
        });
      }
    }
  } catch {
    // A broken old draft is left behind, never in the way.
  }
  return records;
}
