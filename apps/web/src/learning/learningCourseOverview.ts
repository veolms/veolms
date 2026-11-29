import type { CourseAccessResponse } from "@veolms/contracts";

type CurriculumSections = {
  readonly sections: readonly {
    readonly id: string;
    readonly lessons?: readonly {
      readonly resources?: readonly unknown[];
    }[];
  }[];
};
type CourseAccessForOverview = Pick<
  CourseAccessResponse,
  "viewer" | "access" | "openSectionIds"
>;

/**
 * Whether any section in `curriculum` open to the viewer for downloads holds at
 * least one lesson resource. Public curricula keep each resource row (redacted
 * to `"Resource N"` with no file metadata), so an empty result means the
 * viewer's `/overview` answer would not reveal any extra file details.
 */
export function hasDownloadableResourcesInCurriculum(
  curriculum: CurriculumSections | undefined,
  access: CourseAccessForOverview | undefined,
): boolean {
  if (!curriculum || !access || access.viewer === "guest") return false;

  if (access.viewer === "manager" || access.access === "full") {
    return curriculum.sections.some((section) =>
      (section.lessons ?? []).some(
        (lesson) => (lesson.resources?.length ?? 0) > 0,
      ),
    );
  }

  const openSectionIds = access.openSectionIds;
  if (!openSectionIds?.length) return false;
  const open = new Set(openSectionIds);

  return curriculum.sections.some(
    (section) =>
      open.has(section.id) &&
      (section.lessons ?? []).some(
        (lesson) => (lesson.resources?.length ?? 0) > 0,
      ),
  );
}

/**
 * Whether `useLearningCourse` needs the personal `/courses/:idOrSlug/overview`
 * endpoint instead of relying solely on the shared public curriculum:
 *
 * - managers (`viewer === "manager"`) see unpublished lessons and drafts;
 * - courses without a public curriculum (archived/draft) have no static file;
 * - signed-in viewers with download rights (including staff in Student view,
 *   enrolled learners, open-free learners, and partial-access section holders)
 *   need `/overview` for unredacted resource file names, types, and sizes when
 *   at least one downloadable resource exists.
 */
export function shouldLoadPersonalCourseOverview({
  access,
  publicCurriculumMissing,
  curriculum,
}: {
  access: CourseAccessForOverview | undefined;
  publicCurriculumMissing: boolean;
  curriculum: CurriculumSections | undefined;
}): boolean {
  if (access?.viewer === "manager" || publicCurriculumMissing) return true;
  return hasDownloadableResourcesInCurriculum(curriculum, access);
}
