import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type {
  LearnerLessonNote,
  LessonMediaLinkResponse,
  LessonNoteDraftResponse,
  NoteLinkOptions,
  NoteLinks,
  NoteQuiz,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import {
  OFFLINE_FALLBACK_QUERY,
  withOfflineFallback,
} from "../../lib/offline-data";
import { lessonNotesKeys } from "./lesson-notes.keys";
import { lessonNotesService } from "./lesson-notes.service";

/** The lesson's published notes, for the learner's notes stage. */
export function useLearnerLessonNote(
  courseId: string | undefined,
  lessonId: string | undefined,
) {
  return useQuery<LearnerLessonNote, ApiError>({
    queryKey: lessonNotesKeys.learner(courseId ?? "", lessonId ?? ""),
    queryFn: () =>
      withOfflineFallback(
        () => lessonNotesService.getLearnerNote(courseId!, lessonId!),
        async (offline) => offline.lessonNote?.(courseId!, lessonId!),
      ),
    ...OFFLINE_FALLBACK_QUERY,
    enabled: Boolean(courseId && lessonId),
    staleTime: 60_000,
  });
}

/**
 * The address of one picture in a lesson's published notes. The server's
 * link lasts 15 minutes; it is asked for again after 10, so an open page
 * never holds a dead one for long.
 */
export function useLearnerNoteMediaLink(
  courseId: string | undefined,
  lessonId: string | undefined,
  mediaId: string,
) {
  return useQuery<LessonMediaLinkResponse, ApiError>({
    queryKey: lessonNotesKeys.learnerMedia(
      courseId ?? "",
      lessonId ?? "",
      mediaId,
    ),
    queryFn: () =>
      withOfflineFallback(
        () =>
          lessonNotesService.getLearnerNoteMediaLink(
            courseId!,
            lessonId!,
            mediaId,
          ),
        async (offline): Promise<LessonMediaLinkResponse | null> => {
          const url = await offline.lessonNoteMedia?.(
            courseId!,
            lessonId!,
            mediaId,
          );
          // The kept picture does not run out, and only its address is used.
          return url
            ? { url, mimeType: "", expiresAt: "9999-12-31T00:00:00.000Z" }
            : null;
        },
      ),
    ...OFFLINE_FALLBACK_QUERY,
    enabled: Boolean(courseId && lessonId && mediaId),
    staleTime: 10 * 60_000,
    gcTime: 14 * 60_000,
  });
}

/**
 * The owner's notes of a lesson, or null while it has none. Never cached
 * for long: the studio must start from what is saved.
 */
export function useLessonNoteDraft(
  courseId: string,
  lessonId: string,
  options?: {
    /** False only reads what the notes editor already loaded (no request). */
    enabled?: boolean;
  },
) {
  return useQuery<LessonNoteDraftResponse | null, ApiError>({
    enabled: options?.enabled ?? true,
    queryKey: lessonNotesKeys.draft(courseId, lessonId),
    queryFn: async () => {
      try {
        return await lessonNotesService.getDraft(courseId, lessonId);
      } catch (error) {
        if ((error as ApiError).code === "NOTES_NOT_FOUND") return null;
        throw error;
      }
    },
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

/** One quiz inside the published notes. Not retried on 404 or 409. */
export function useNoteQuiz(
  courseId: string,
  lessonId: string,
  quizId: string,
  enabled: boolean,
) {
  return useQuery<NoteQuiz, ApiError>({
    queryKey: lessonNotesKeys.noteQuiz(courseId, lessonId, quizId),
    queryFn: () => lessonNotesService.getNoteQuiz(courseId, lessonId, quizId),
    enabled,
    staleTime: 60_000,
    // The reader holds the learner's place in the quiz; a refetch on focus
    // could swap the questions under an answer.
    refetchOnWindowFocus: false,
    retry: (failureCount, error) =>
      error.status !== 404 && error.status !== 409 && failureCount < 3,
  });
}

/** The quizzes and labs staff may link from this lesson's notes. */
export function useNoteLinkOptions(
  courseId: string,
  lessonId: string,
  enabled: boolean,
) {
  return useQuery<NoteLinkOptions, ApiError>({
    queryKey: lessonNotesKeys.linkOptions(courseId, lessonId),
    queryFn: () => lessonNotesService.getLinkOptions(courseId, lessonId),
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

/**
 * What blocks each quiz and lab the draft links to. Ids go in document
 * order, repeats included, so the server can flag a repeat as `duplicate`.
 */
export function useNoteLinks(
  courseId: string,
  lessonId: string,
  refs: { quizIds: string[]; assignmentIds: string[] },
  options?: {
    /** False only reads an answer already loaded (no request). */
    enabled?: boolean;
  },
) {
  const ids = `q:${refs.quizIds.join(",")}|a:${refs.assignmentIds.join(",")}`;
  return useQuery<NoteLinks, ApiError>({
    queryKey: lessonNotesKeys.links(courseId, lessonId, ids),
    queryFn: () => lessonNotesService.getLinks(courseId, lessonId, refs),
    enabled:
      (options?.enabled ?? true) &&
      (refs.quizIds.length > 0 || refs.assignmentIds.length > 0),
    staleTime: 0,
    // A quiz or lab is often deleted or published in another tab (a note
    // card's "Edit quiz" opens the quiz builder in one): asked again on
    // coming back, so the cards and the page's counts follow.
    refetchOnWindowFocus: true,
  });
}

/**
 * Asks again about every quiz and lab of the lesson's notes (the cards'
 * warnings) and what may be added: after a quiz or lab was edited elsewhere.
 */
export function useRefreshNoteLinks(courseId: string, lessonId: string) {
  const queryClient = useQueryClient();
  return useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: lessonNotesKeys.linksOfLesson(courseId, lessonId),
    });
    void queryClient.invalidateQueries({
      queryKey: lessonNotesKeys.linkOptions(courseId, lessonId),
    });
  }, [queryClient, courseId, lessonId]);
}
