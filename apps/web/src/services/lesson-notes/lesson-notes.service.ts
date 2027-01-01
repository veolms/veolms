import type {
  ImportNotionImageRequest,
  ImportNotionImageResponse,
  LearnerLessonNote,
  LessonMediaLinkResponse,
  LessonNoteDraftResponse,
  NoteLinkOptions,
  NoteLinks,
  NoteQuiz,
  NoteQuizCheckRequest,
  NoteQuizCheckResponse,
  RestoreNotesRequest,
  RestoreResult,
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
  deleteNotes: (
    courseId: string,
    lessonId: string,
  ): Promise<{ success: true; deletedAt: string | null }> =>
    api.delete<{ success: true; deletedAt: string | null }>(
      `${ownerNotesPath(courseId, lessonId)}/draft`,
    ),

  /** Restores previously deleted notes at `deletedAt`. */
  restoreNotes: (
    courseId: string,
    lessonId: string,
    body: RestoreNotesRequest,
  ): Promise<RestoreResult> =>
    api.post<RestoreResult>(
      `${ownerNotesPath(courseId, lessonId)}/restore`,
      body,
    ),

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

  /**
   * One quiz of the published notes, behind the lesson's lock. 404 when the
   * quiz is not in the published notes.
   */
  getNoteQuiz: (
    courseId: string,
    lessonId: string,
    quizId: string,
  ): Promise<NoteQuiz> =>
    api.get<NoteQuiz>(
      `${learnerNotesPath(courseId, lessonId)}/quizzes/${encodeURIComponent(quizId)}`,
    ),

  /**
   * Checks one answer. 409 `NOTE_QUIZ_CHANGED` when the question changed
   * since the learner opened it.
   */
  checkNoteQuestion: (
    courseId: string,
    lessonId: string,
    quizId: string,
    body: NoteQuizCheckRequest,
  ): Promise<NoteQuizCheckResponse> =>
    api.post<NoteQuizCheckResponse>(
      `${learnerNotesPath(courseId, lessonId)}/quizzes/${encodeURIComponent(quizId)}/check`,
      body,
    ),

  /** The quizzes and labs staff may link from the notes, with what blocks each. */
  getLinkOptions: (
    courseId: string,
    lessonId: string,
  ): Promise<NoteLinkOptions> =>
    api.get<NoteLinkOptions>(
      `${ownerNotesPath(courseId, lessonId)}/link-options`,
    ),

  /**
   * Checks the quizzes and labs the draft links to. Ids are comma-joined, in
   * document order with repeats (the server flags a repeat as `duplicate`).
   */
  getLinks: (
    courseId: string,
    lessonId: string,
    refs: { quizIds: string[]; assignmentIds: string[] },
  ): Promise<NoteLinks> =>
    api.get<NoteLinks>(`${ownerNotesPath(courseId, lessonId)}/links`, {
      params: {
        ...(refs.quizIds.length > 0 ? { quizIds: refs.quizIds.join(",") } : {}),
        ...(refs.assignmentIds.length > 0
          ? { assignmentIds: refs.assignmentIds.join(",") }
          : {}),
      },
    }),
};
