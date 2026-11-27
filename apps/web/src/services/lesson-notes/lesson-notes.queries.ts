import { useQuery } from "@tanstack/react-query";
import type {
  LearnerLessonNote,
  LessonMediaLinkResponse,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { lessonNotesKeys } from "./lesson-notes.keys";
import { lessonNotesService } from "./lesson-notes.service";

/** The lesson's published notes, for the learner's notes stage. */
export function useLearnerLessonNote(
  courseId: string | undefined,
  lessonId: string | undefined,
) {
  return useQuery<LearnerLessonNote, ApiError>({
    queryKey: lessonNotesKeys.learner(courseId ?? "", lessonId ?? ""),
    queryFn: () => lessonNotesService.getLearnerNote(courseId!, lessonId!),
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
      lessonNotesService.getLearnerNoteMediaLink(courseId!, lessonId!, mediaId),
    enabled: Boolean(courseId && lessonId && mediaId),
    staleTime: 10 * 60_000,
    gcTime: 14 * 60_000,
  });
}
