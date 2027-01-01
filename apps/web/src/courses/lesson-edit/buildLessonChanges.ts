import type { LessonContent } from "@veolms/contracts";
import type { LessonDraftFields } from "./useLessonSave";

/** A lesson as the person has it now. */
export interface LessonDraftState {
  title: string;
  description?: string | null;
  contentType: "video" | "document" | "quiz" | "audio" | "image";
  contentMediaId?: string | null;
  durationSeconds?: number;
  isPublished?: boolean;
  isPreview?: boolean;
  readingBody?: string;
  /** What each kind holds, as the server last said. */
  contents?: LessonContent[];
}

/** The lesson as last saved (what the changes are measured against). */
export interface LessonSavedState {
  title: string;
  description?: string | null;
  contentType: LessonDraftState["contentType"];
  contentMediaId?: string | null;
  isPublished?: boolean;
  isPreview?: boolean;
  readingBody?: string;
}

export interface LessonChanges {
  /** What to hand to `useLessonSave().save` (with the lesson's id). */
  fields: LessonDraftFields;
  /** Whether the reading text changed (it is then part of `fields`). */
  readingChanged: boolean;
  /** The saved reading was the description: saving the text empties it. */
  movesLegacyReading: boolean;
  /** The lesson's saved state once `fields` are saved. */
  snapshot: {
    title: string;
    description: string;
    contentType: LessonDraftState["contentType"];
    contentMediaId: string | null;
    durationSeconds?: number;
    isPublished: boolean;
    isPreview: boolean;
    readingBody: string;
  };
  /** Nothing to send. */
  isEmpty: boolean;
}

/**
 * What a save of `lesson` must send, measured against `saved`. Only what
 * changed is sent: the API asks for a permission per field (details,
 * content, publishing), so an untouched field must not ask for one the
 * editor may not hold. The title must already be non-empty.
 */
export function buildLessonChanges(
  lesson: LessonDraftState,
  saved: LessonSavedState,
): LessonChanges {
  const title = lesson.title.trim();
  const isPublished =
    lesson.isPublished !== undefined ? lesson.isPublished : true;
  const isPreview = lesson.isPreview !== undefined ? lesson.isPreview : false;
  const typeChanged = lesson.contentType !== saved.contentType;
  // A switch shows the selected kind's own file, which the server brings
  // back itself: no file is sent with it.
  const contentMediaId = typeChanged
    ? lesson.contentType === "quiz"
      ? null
      : (lesson.contents?.find(
          (content) => content.contentType === lesson.contentType,
        )?.mediaId ?? null)
    : (lesson.contentMediaId ?? null);
  const readingBody = lesson.readingBody ?? "";
  // A lesson made in this session has no saved text yet: "" (any text
  // written for it is a change to save).
  const readingChanged = readingBody !== (saved.readingBody ?? "");
  // A reading written before kinds existed was its description; saved as
  // the document's text, the server empties the description.
  const movesLegacyReading =
    readingChanged &&
    !lesson.contents?.some((content) => content.contentType === "document") &&
    saved.contentType === "document" &&
    !saved.contentMediaId &&
    (saved.description || "").trim() !== "" &&
    (lesson.description || "") === (saved.description || "");

  const fields: LessonDraftFields = {};
  if (title !== saved.title.trim()) fields.title = title;
  if (
    !movesLegacyReading &&
    (lesson.description || "") !== (saved.description || "")
  ) {
    fields.description = lesson.description || "";
  }
  if (typeChanged) {
    fields.contentType = lesson.contentType;
  } else if (contentMediaId !== (saved.contentMediaId ?? null)) {
    fields.contentMediaId = contentMediaId;
  }
  if (isPublished !== (saved.isPublished ?? true)) {
    fields.isPublished = isPublished;
  }
  if (isPreview !== (saved.isPreview ?? false)) {
    fields.isPreview = isPreview;
  }
  const isEmpty = Object.keys(fields).length === 0 && !readingChanged;
  if (readingChanged) fields.readingBody = readingBody;

  return {
    fields,
    readingChanged,
    movesLegacyReading,
    isEmpty,
    snapshot: {
      title,
      description: movesLegacyReading ? "" : lesson.description || "",
      contentType: lesson.contentType,
      contentMediaId,
      durationSeconds: lesson.durationSeconds,
      isPublished,
      isPreview,
      readingBody,
    },
  };
}
