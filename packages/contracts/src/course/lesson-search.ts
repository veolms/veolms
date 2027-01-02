import { z } from "zod";

export const lessonSearchParamsSchema = z.object({
  idOrSlug: z
    .string()
    .min(1)
    .max(160)
    .meta({ description: "Course UUID or URL-safe slug." }),
});

export const lessonSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(100),
});

/** About a minute of a lesson's video where the words are said. */
export const lessonSearchMomentSchema = z.object({
  lessonId: z.uuid(),
  /** Language tag of the subtitles the text is from, such as `hi-Latn`. */
  language: z.string(),
  startSeconds: z.number().nonnegative(),
  endSeconds: z.number().nonnegative(),
  text: z.string(),
});

export const lessonSearchResponseSchema = z.object({
  /** In the course's order, then the video's. */
  moments: z.array(lessonSearchMomentSchema),
  /** Whether more was found than is listed here. */
  hasMore: z.boolean(),
});

export type LessonSearchParams = z.infer<typeof lessonSearchParamsSchema>;
export type LessonSearchQuery = z.infer<typeof lessonSearchQuerySchema>;
export type LessonSearchMoment = z.infer<typeof lessonSearchMomentSchema>;
export type LessonSearchResponse = z.infer<typeof lessonSearchResponseSchema>;
