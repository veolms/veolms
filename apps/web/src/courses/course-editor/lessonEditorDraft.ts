import {
  keptKey,
  LEGACY_BASE,
  LEGACY_TAB,
  type KeptRecord,
} from "../../editing/drafts";
import { putMany } from "../../editing/drafts/draftDb";
import { onForgotten } from "../../editing/drafts/draftWriter";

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

const isText = (value: unknown) => typeof value === "string";
const isFlag = (value: unknown) => typeof value === "boolean";
const isContentKind = (value: unknown) =>
  value === "video" ||
  value === "audio" ||
  value === "image" ||
  value === "document" ||
  value === "quiz";

const LEGACY_VALUE_CHECKS: Record<string, (value: unknown) => boolean> = {
  title: isText,
  description: isText,
  contentType: isContentKind,
  isPublished: isFlag,
  isPreview: isFlag,
  readingBody: isText,
};

/**
 * Whether a value read from an old draft is what its field holds. Parsed
 * JSON is not trusted: "Use mine" would hand a wrong kind (a number as the
 * title) straight to the lesson.
 */
export function isLegacyFieldValue(field: string, value: unknown): boolean {
  return LEGACY_VALUE_CHECKS[field]?.(value) === true;
}

/** One old localStorage draft, and the kept records read from it. */
export interface LegacyDraft {
  storageKey: string;
  records: KeptRecord[];
  /** Each record's field in the stored JSON, by the record's key. */
  fields: Record<string, string>;
  /** The stored JSON holds its fields under this name; otherwise at its top. */
  under?: string;
}

function removeFromStorage(storageKey: string) {
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Storage that cannot be reached cannot be cleaned.
  }
}

/** Each old draft's listener, so a draft read again does not add a second. */
const watching = new Map<string, () => void>();

function stopWatching(storageKey: string) {
  watching.get(storageKey)?.();
  watching.delete(storageKey);
}

/**
 * While a draft is still in localStorage (its copy not confirmed stored), a
 * record the person answers (Discard, Keep theirs, Use mine, saved) is taken
 * out of it, and the draft itself once none is left: otherwise the next
 * reload would offer a rejected draft again.
 */
function watchForgotten(draft: LegacyDraft) {
  stopWatching(draft.storageKey);
  const left = new Set(draft.records.map((record) => record.key));
  const stop = onForgotten((key) => {
    const field = draft.fields[key];
    if (!field || !left.delete(key)) return;
    if (left.size === 0) {
      stopWatching(draft.storageKey);
      removeFromStorage(draft.storageKey);
      return;
    }
    try {
      const raw = window.localStorage.getItem(draft.storageKey);
      if (!raw) return;
      const stored = JSON.parse(raw) as Record<string, unknown>;
      const holder = draft.under
        ? (stored[draft.under] as Record<string, unknown>)
        : stored;
      delete holder[field];
      window.localStorage.setItem(draft.storageKey, JSON.stringify(stored));
    } catch {
      // A draft that cannot be rewritten is offered again, never lost.
    }
  });
  watching.set(draft.storageKey, stop);
}

/**
 * Returns the old drafts' records for the provider to offer, and removes
 * each draft from localStorage only once its records are written to
 * IndexedDB and the transaction has completed. A draft removed first is lost
 * on the next reload when the write fails (no IndexedDB, a failed transaction).
 * The provider stages the same records itself; this write is the one that
 * says whether they reached the disk.
 */
export function moveLegacyDrafts(drafts: readonly LegacyDraft[]): KeptRecord[] {
  // Nothing in it to keep: nothing to lose.
  for (const draft of drafts) {
    if (draft.records.length === 0) removeFromStorage(draft.storageKey);
    else watchForgotten(draft);
  }
  const records = drafts.flatMap((draft) => draft.records);
  if (records.length === 0) return [];
  void putMany(records, true).then((stored) => {
    // `putMany` also answers true where IndexedDB does not exist.
    if (stored !== true || typeof indexedDB === "undefined") return;
    for (const draft of drafts) {
      stopWatching(draft.storageKey);
      removeFromStorage(draft.storageKey);
    }
  });
  return records;
}

/**
 * The drafts the curriculum's lesson card kept in localStorage before
 * unsaved work was kept in IndexedDB: moved once into kept records
 * (offered, never applied silently) and removed there once stored (see
 * `moveLegacyDrafts`). One lesson's, or every lesson's of the course.
 */
export function moveLegacyCardDrafts(
  userId: string,
  courseId: string,
  lessonId?: string,
): KeptRecord[] {
  if (typeof window === "undefined") return [];
  const prefix = `${LESSON_EDITOR_DRAFT_STORAGE_PREFIX}${courseId}:`;
  const keys: string[] = [];
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(prefix) || key.endsWith(":page")) continue;
      if (lessonId && key !== prefix + lessonId) continue;
      keys.push(key);
    }
  } catch {
    return [];
  }
  const drafts: LegacyDraft[] = [];
  for (const key of keys) {
    try {
      const raw = window.localStorage.getItem(key);
      const parsed = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
      const lesson = key.slice(prefix.length);
      const updatedAt =
        typeof parsed.savedAt === "number" ? parsed.savedAt : Date.now();
      const records: KeptRecord[] = [];
      const fields: Record<string, string> = {};
      for (const [field, path, label] of CARD_FIELDS) {
        // A field of the wrong kind is dropped; the others are kept.
        if (!isLegacyFieldValue(field, parsed[field])) continue;
        const key = keptKey(userId, courseId, lesson, path, LEGACY_TAB);
        fields[key] = field;
        records.push({
          key,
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
      drafts.push({ storageKey: key, records, fields });
    } catch {
      // A broken old draft is left behind, never in the way.
    }
  }
  return moveLegacyDrafts(drafts);
}
