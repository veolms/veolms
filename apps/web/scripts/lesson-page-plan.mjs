// Which lesson pages a build writes and how they are shared out: the parts
// of build-lesson-pages.mjs that need no build and no API.

import os from "node:os";

export const FIRST_SECTION_FLAG = "--first-section";
export const NO_LESSONS_FLAG = "--no-lessons";
/**
 * `--lessons=<course>:<count>[,<course>:<count>]`: lesson pages for those
 * courses only, their first <count> lessons each. For trying lesson pages
 * locally without building every lesson of every course.
 */
export const ONLY_LESSONS_PREFIX = "--lessons=";
/** As in src/learning/prerenderLearningPaths.ts. */
const FIRST_SECTION_LECTURE_COUNT = 5;
const DEFAULT_WORKERS = 2;

/** What the build's flags ask for. */
export function readLessonScope(args) {
  const onlyLessons =
    args
      .find((argument) => argument.startsWith(ONLY_LESSONS_PREFIX))
      ?.slice(ONLY_LESSONS_PREFIX.length) ?? "";
  // Skipping lessons entirely wins when both flags are passed; a list of
  // courses builds every lesson it asks for.
  const scope = args.includes(NO_LESSONS_FLAG)
    ? "none"
    : onlyLessons
      ? "all-lectures"
      : args.includes(FIRST_SECTION_FLAG)
        ? "first-section"
        : "all-lectures";
  const only = new Map(
    onlyLessons
      .split(",")
      .map((entry) => entry.trim().split(":"))
      .filter(([slug, count]) => slug && Number(count) > 0)
      .map(([slug, count]) => [slug, Math.floor(Number(count))]),
  );
  return { scope, only, onlyLessons };
}

/**
 * The addresses of one course's lesson pages: `/learn/<course>` and one for
 * each lesson. `lessonCount` null: the course has no published curriculum.
 */
export function courseLessonPaths(slug, lessonCount, { scope, only }) {
  if (scope === "none" || lessonCount === null) return [];
  const course = `/learn/${encodeURIComponent(slug)}`;
  const count = Math.min(
    lessonCount,
    only.get(slug) ?? lessonCount,
    scope === "first-section" ? FIRST_SECTION_LECTURE_COUNT : lessonCount,
  );
  return [
    course,
    ...Array.from(
      { length: count },
      (_, index) => `${course}/lecture-${index + 1}`,
    ),
  ];
}

/** Child processes rendering lesson pages: `VEO_LESSON_WORKERS`. */
export function lessonWorkerCount(
  configured = process.env.VEO_LESSON_WORKERS,
  cpus = os.availableParallelism(),
) {
  if (configured === undefined || configured === "") {
    return Math.min(DEFAULT_WORKERS, cpus);
  }
  const count = Number(configured);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(
      `VEO_LESSON_WORKERS must be a whole number of at least 1, not "${configured}".`,
    );
  }
  return count;
}

/**
 * Pages each process renders at once. `VEO_PRERENDER_CONCURRENCY` is the
 * total over all of them: it is how hard the build may press the live API,
 * whatever the number of processes. Each process renders at least one, so
 * the total is passed only when there are more processes than it. Unset:
 * one each.
 */
export function renderConcurrencyShares(
  processes,
  configured = process.env.VEO_PRERENDER_CONCURRENCY,
) {
  const total = Math.floor(Number(configured)) || processes;
  return Array.from({ length: processes }, (_, index) =>
    Math.max(
      1,
      Math.floor(total / processes) + (index < total % processes ? 1 : 0),
    ),
  );
}

/**
 * The items in at most `count` runs of near-equal length, in order: a
 * course's lessons stay together, so few processes read its curriculum.
 */
export function splitIntoShards(items, count) {
  const shards = Math.min(count, items.length);
  return Array.from({ length: shards }, (_, index) =>
    items.slice(
      Math.floor((index * items.length) / shards),
      Math.floor(((index + 1) * items.length) / shards),
    ),
  );
}
