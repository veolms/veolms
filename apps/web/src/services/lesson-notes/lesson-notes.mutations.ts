import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  ImportNotionImageRequest,
  ImportNotionImageResponse,
  LessonNoteDraftResponse,
  NoteQuizCheckRequest,
  NoteQuizCheckResponse,
  RestoreNotesRequest,
  RestoreResult,
  SaveLessonNoteRequest,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { courseKeys } from "../courses";
import { lessonNotesKeys } from "./lesson-notes.keys";
import { lessonNotesService } from "./lesson-notes.service";

/** Saves the owner's draft; the answer becomes the cached draft. */
export function useSaveLessonNoteDraft(courseId: string, lessonId: string) {
  const queryClient = useQueryClient();
  return useMutation<LessonNoteDraftResponse, ApiError, SaveLessonNoteRequest>({
    mutationFn: (body) =>
      lessonNotesService.saveDraft(courseId, lessonId, body),
    onSuccess: (saved) => {
      queryClient.setQueryData(
        lessonNotesKeys.draft(courseId, lessonId),
        saved,
      );
    },
  });
}

/** Publishes the saved draft; learners' copies are asked for again. */
export function usePublishLessonNote(courseId: string, lessonId: string) {
  const queryClient = useQueryClient();
  return useMutation<LessonNoteDraftResponse, ApiError, void>({
    mutationFn: () => lessonNotesService.publish(courseId, lessonId),
    onSuccess: (published) => {
      queryClient.setQueryData(
        lessonNotesKeys.draft(courseId, lessonId),
        published,
      );
      void queryClient.invalidateQueries({
        queryKey: lessonNotesKeys.allLearner(),
      });
      // Publishing changes which linked quizzes and labs are in the notes.
      void queryClient.invalidateQueries({
        queryKey: lessonNotesKeys.linksOfLesson(courseId, lessonId),
      });
      // The curriculum shows a Notes entry from the course overview.
      void queryClient.invalidateQueries({ queryKey: courseKeys.overviews() });
    },
  });
}

/** Deletes the notes (draft and published copy). */
export function useDeleteLessonNote(courseId: string, lessonId: string) {
  const queryClient = useQueryClient();
  return useMutation<
    { success: true; deletedAt: string | null },
    ApiError,
    void
  >({
    mutationFn: () => lessonNotesService.deleteNotes(courseId, lessonId),
    onSuccess: () => {
      queryClient.setQueryData(lessonNotesKeys.draft(courseId, lessonId), null);
      void queryClient.invalidateQueries({
        queryKey: lessonNotesKeys.allLearner(),
      });
      // The curriculum shows a Notes entry from the course overview.
      void queryClient.invalidateQueries({ queryKey: courseKeys.overviews() });
    },
  });
}

/** Restores soft-deleted lesson notes so they can be undone after Save. */
export function useRestoreLessonNote(courseId: string, lessonId: string) {
  const queryClient = useQueryClient();
  return useMutation<RestoreResult, ApiError, RestoreNotesRequest>({
    mutationFn: (body) =>
      lessonNotesService.restoreNotes(courseId, lessonId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: lessonNotesKeys.draft(courseId, lessonId),
      });
      void queryClient.invalidateQueries({
        queryKey: lessonNotesKeys.allLearner(),
      });
      void queryClient.invalidateQueries({ queryKey: courseKeys.overviews() });
    },
  });
}

/**
 * Checks one answer of a note quiz. When the question changed under the
 * learner (409 `NOTE_QUIZ_CHANGED`), or is no longer a fit for a note (409
 * `NOTE_QUIZ_GRADED`) or gone (404), the quiz is asked for again: it then
 * errors and the block hides itself.
 */
export function useCheckNoteQuestion(
  courseId: string,
  lessonId: string,
  quizId: string,
) {
  const queryClient = useQueryClient();
  return useMutation<NoteQuizCheckResponse, ApiError, NoteQuizCheckRequest>({
    mutationFn: (body) =>
      lessonNotesService.checkNoteQuestion(courseId, lessonId, quizId, body),
    onError: (error) => {
      if (
        error.code === "NOTE_QUIZ_CHANGED" ||
        error.code === "NOTE_QUIZ_GRADED" ||
        error.status === 404
      ) {
        void queryClient.invalidateQueries({
          queryKey: lessonNotesKeys.noteQuiz(courseId, lessonId, quizId),
        });
      }
    },
  });
}

/** Fetches one picture of a Notion paste through the server. */
export function useImportNotionImage(courseId: string, lessonId: string) {
  return useMutation<
    ImportNotionImageResponse,
    ApiError,
    { body: ImportNotionImageRequest; signal?: AbortSignal }
  >({
    mutationFn: ({ body, signal }) =>
      lessonNotesService.importNotionImage(courseId, lessonId, body, signal),
  });
}
