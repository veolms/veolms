import type {
  ImportNotionImageRequest,
  ImportNotionImageResponse,
  LearnerLessonNote,
  LessonMediaLinkResponse,
  LessonNoteDraftResponse,
  SaveLessonNoteRequest,
} from "@veolms/contracts";
import { api } from "../../lib/api-client";

const learnerNotesPath = (courseId: string, lessonId: string) =>
  `/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lessonId)}/notes`;

const ownerNotesPath = (courseId: string, lessonId: string) =>
  `/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lessonId)}/notes`;

export const lessonNotesService = {
  /**
   * The owner's notes of a lesson (draft, and whether and when published).
   * 404 `NOTES_NOT_FOUND` while the lesson has none.
   */
  getDraft: (
    courseId: string,
    lessonId: string,
  ): Promise<LessonNoteDraftResponse> =>
    api.get<LessonNoteDraftResponse>(
      `${ownerNotesPath(courseId, lessonId)}/draft`,
    ),

  /**
   * Saves the draft. With `expectedUpdatedAt`, a draft changed elsewhere
   * since is not overwritten: 409 `NOTES_CHANGED`.
   */
  saveDraft: (
    courseId: string,
    lessonId: string,
    body: SaveLessonNoteRequest,
  ): Promise<LessonNoteDraftResponse> =>
    api.put<LessonNoteDraftResponse>(
      `${ownerNotesPath(courseId, lessonId)}/draft`,
      body,
    ),

  /** Publishes the saved draft for learners. */
  publish: (
    courseId: string,
    lessonId: string,
  ): Promise<LessonNoteDraftResponse> =>
    api.post<LessonNoteDraftResponse>(
      `${ownerNotesPath(courseId, lessonId)}/publish`,
      {},
    ),

  /** Deletes the notes: the draft and the published copy. */
  deleteNotes: (courseId: string, lessonId: string): Promise<unknown> =>
    api.delete(`${ownerNotesPath(courseId, lessonId)}/draft`),

  /**
   * Brings one picture of a Notion paste over: the server fetches it from
   * Notion and answers SVG text or a stored media id.
   */
  importNotionImage: (
    courseId: string,
    lessonId: string,
    body: ImportNotionImageRequest,
    signal?: AbortSignal,
  ): Promise<ImportNotionImageResponse> =>
    api.post<ImportNotionImageResponse>(
      `${ownerNotesPath(courseId, lessonId)}/import-image`,
      body,
      signal ? { signal } : undefined,
    ),

  /**
   * The published notes of a lesson, behind the same lock as the lesson's
   * video. 404 `NOTES_NOT_PUBLISHED` when the lesson has none.
   */
  getLearnerNote: (
    courseId: string,
    lessonId: string,
  ): Promise<LearnerLessonNote> =>
    api.get<LearnerLessonNote>(learnerNotesPath(courseId, lessonId)),

  /** A short-lived address (15 minutes) of a picture in the published notes. */
  getLearnerNoteMediaLink: (
    courseId: string,
    lessonId: string,
    mediaId: string,
  ): Promise<LessonMediaLinkResponse> =>
    api.get<LessonMediaLinkResponse>(
      `${learnerNotesPath(courseId, lessonId)}/media/${encodeURIComponent(mediaId)}`,
    ),
};
