import type {
  LearnerLessonNote,
  LessonMediaLinkResponse,
} from "@veolms/contracts";
import { api } from "../../lib/api-client";

const learnerNotesPath = (courseId: string, lessonId: string) =>
  `/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lessonId)}/notes`;

export const lessonNotesService = {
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
