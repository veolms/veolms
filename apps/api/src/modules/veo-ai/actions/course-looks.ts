/** How a course and its parts look now, for the actions that change them. */
import type { courseEditorDataResponseSchema } from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import type { LookContext } from "./action.ts";

export type CourseNow = z.infer<typeof courseEditorDataResponseSchema>;
type Section = CourseNow["sections"][number];
type Lesson = NonNullable<Section["lessons"]>[number];

export const EXAMPLE = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
export const id = z.uuid();
export const ofCourse = { courseId: id };

/** Up to 20 different things, for one click. */
export const idList = z
  .array(id)
  .min(1)
  .max(20)
  .refine((ids) => new Set(ids).size === ids.length, "The same id twice.");

/** The course as its editor has it, checked as the person. */
export const readCourse = async (
  { api }: Pick<LookContext, "api">,
  courseId: string,
): Promise<CourseNow> =>
  (await api.get(`/courses/${courseId}/editor`)) as CourseNow;

/** Learners can open it: published, or archived (who joined keeps it). */
export const isOpen = ({ course }: CourseNow): boolean =>
  course.status !== "draft";

export const lessonsOf = (now: CourseNow): Lesson[] =>
  now.sections.flatMap((section) => section.lessons ?? []);

const missing = (what: string) =>
  new AppError(
    404,
    `${what.toUpperCase()}_NOT_FOUND`,
    `This course has no ${what} with that id.`,
  );

/** These parts of the course, in the order asked for; 404 for any other. */
function pick<T extends { id: string }>(
  what: string,
  all: readonly T[],
  ids: readonly string[],
): T[] {
  return ids.map((wanted) => {
    const found = all.find((one) => one.id === wanted);
    if (!found) throw missing(what);
    return found;
  });
}

export const sectionsIn = (now: CourseNow, ids: readonly string[]) =>
  pick("section", now.sections, ids);
export const lessonsIn = (now: CourseNow, ids: readonly string[]) =>
  pick("lesson", lessonsOf(now), ids);
export const resourcesIn = (now: CourseNow, ids: readonly string[]) =>
  pick(
    "resource",
    lessonsOf(now).flatMap((lesson) =>
      (lesson.resources ?? []).map((resource) => ({
        ...resource,
        lesson: lesson.title,
      })),
    ),
    ids,
  );

export const titles = (things: readonly { title: string }[]): string[] =>
  things.map((thing) => thing.title);

/** `lesson "Timers"`, or `3 lessons: "A", "B", "C"`. */
export const named = (
  what: string,
  things: readonly { title: string }[],
): string => {
  const list = things.map((thing) => `"${thing.title}"`).join(", ");
  return things.length === 1
    ? `${what} ${list}`
    : `${things.length} ${what}s: ${list}`;
};

export const inCourse = ({ course }: CourseNow): string =>
  `in the course "${course.title}"`;

/** All that learners meet in a lesson: a click shows only what was asked. */
const contentOfLesson = (lesson: Lesson) => ({
  title: lesson.title,
  description: lesson.description,
  contentType: lesson.contentType,
  mediaId: lesson.contentMediaId,
  thumbnailMediaId: lesson.thumbnailMediaId,
  isPublished: lesson.isPublished,
  isPreview: lesson.isPreview,
  contents: (lesson.contents ?? []).map(({ contentType, mediaId, body }) => ({
    contentType,
    mediaId,
    body,
  })),
  files: (lesson.resources ?? []).map(({ title, mediaAssetId }) => ({
    title,
    mediaAssetId,
  })),
});
export const contentOfLessons = (lessons: readonly Lesson[]) =>
  lessons.map(contentOfLesson);
/** What learners pay and get. The automatic price abroad moves with the day's
 * rate, so a click does not wait for the same one. */
function termsOf({ pricing, accessRules }: CourseNow) {
  const { id: _price, international, ...price } = pricing ?? {};
  const { id: _rule, ...access } = accessRules ?? {};
  return {
    price: {
      ...price,
      international: pricing?.internationalAuto
        ? "follows the day's rate"
        : (international ?? null),
    },
    access,
  };
}
export const contentOfCourse = (now: CourseNow) => ({
  ...termsOf(now),
  ...partsOfCourse(now),
});
const partsOfCourse = ({ course, sections, includes }: CourseNow) => ({
  title: course.title,
  shortDescription: course.shortDescription,
  description: course.description,
  difficulty: course.difficulty,
  categoryId: course.categoryId,
  instructorAlias: course.instructorAlias,
  thumbnailMediaId: course.thumbnailMediaId,
  trailerMediaId: course.trailerMediaId,
  bannerMediaId: course.bannerMediaId,
  coverArtMediaId: course.coverArtMediaId,
  includes: (includes ?? []).map(({ text, detail }) => ({ text, detail })),
  sections: sections.map((section) => ({
    title: section.title,
    lessons: contentOfLessons(section.lessons ?? []),
  })),
});

/** Refused while a YouTube video is on its way into one of these lessons:
 * nobody could say what the click would show. */
export async function noImportRunning(
  { services }: Pick<LookContext, "services">,
  courseId: string,
  lessons: readonly Lesson[],
): Promise<void> {
  const open = await services.openImports(courseId);
  const waiting = lessons.filter((lesson) => open.includes(lesson.id));
  if (waiting.length)
    throw new AppError(
      409,
      "IMPORT_RUNNING",
      `A YouTube video is still on its way into the ${named("lesson", waiting)}. Ask again when it is there.`,
    );
}

/** The same fields, with the name of each file next to its id, also inside
 * lists: the files of a course's lessons. */
export async function withFileNames(
  context: Pick<LookContext, "services" | "actor">,
  courseId: string,
  fields: Record<string, unknown>,
) {
  const { services, actor } = context;
  const naming = async (key: string, value: unknown): Promise<unknown> => {
    if (Array.isArray(value)) {
      const items: unknown[] = [];
      for (const item of value) items.push(await naming("", item));
      return items;
    }
    if (value && typeof value === "object")
      return await withFileNames(
        context,
        courseId,
        value as Record<string, unknown>,
      );
    if (!/mediaId$|MediaId$|mediaAssetId$/u.test(key)) return value;
    if (!id.safeParse(value).success) return value ?? null;
    const name = await services.fileName(courseId, value as string, actor.id);
    return `${name ?? "a file somebody else sent"} (${value as string})`;
  };
  // One after the other: a whole course has more files than the database has
  // connections.
  const named: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields))
    named[key] = await naming(key, value);
  return named as Record<string, string | null>;
}

/** The fields of `now` that `change` also has. */
export const sameFields = (
  now: Record<string, unknown>,
  change: Record<string, unknown>,
) =>
  Object.fromEntries(
    Object.keys(change).map((key) => [key, now[key] ?? null]),
  ) as Record<string, string | null>;
