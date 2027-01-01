import { useMemo } from "react";

import { lessonPictureUrl } from "../../courses/lessonPicture";
import { useLearningCourse } from "../../learning/useLearningCourse";

export interface LessonFacts {
  durationSeconds: number | null;
  /** May be a sized copy that does not exist: see `showOriginalThumbnail`. */
  thumbnailUrl: string | null;
}

/** Each lesson's length and picture, by lesson id, from the course read. */
export function useLessonFacts(
  courseSlug: string | undefined,
): ReadonlyMap<string, LessonFacts> {
  const { data } = useLearningCourse(courseSlug);
  return useMemo(
    () =>
      new Map(
        data?.sections
          .flatMap((section) => section.lessons ?? [])
          .map((lesson) => [
            lesson.id,
            {
              durationSeconds: lesson.durationSeconds || null,
              thumbnailUrl:
                lessonPictureUrl({
                  thumbnailMediaId: lesson.thumbnailMediaId,
                  videoMediaId:
                    lesson.contentType === "video"
                      ? lesson.contentMediaId
                      : null,
                }) ?? null,
            },
          ]),
      ),
    [data],
  );
}
