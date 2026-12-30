/** A course as a whole, and its sections. */
import {
  createCourseRequestSchema,
  createCourseSectionRequestSchema,
  updateCourseBasicsRequestSchema,
  type CourseValidationResponse,
} from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { defineAction, type Look, type LookContext } from "./action.ts";
import {
  EXAMPLE,
  id,
  idList,
  inCourse,
  isOpen,
  lessonsOf,
  named,
  contentOfCourse,
  noImportRunning,
  ofCourse,
  readCourse,
  withFileNames,
  sameFields,
  sectionsIn,
  titles,
} from "./course-looks.ts";

const door = "courses_change";
const { title } = createCourseSectionRequestSchema.shape;

const createCourse = defineAction({
  door,
  action: "create_course",
  does: "Make a new course, as a draft learners cannot see.",
  example: { title: "Node.js from zero" },
  input: z.strictObject(
    createCourseRequestSchema.omit({ difficultyLevel: true }).shape,
  ),
  permission: "course.create",
  mode: "change",
  look: async (_context, input) => ({
    says: `Make the course "${input.title}".`,
  }),
  calls: (input) => [{ method: "POST", path: "/courses", body: input }],
});

const editCourse = defineAction({
  door,
  action: "edit_course",
  does: "Change a course's title, texts, category, level, name shown for the teacher, or pictures and trailer (ids of uploaded media).",
  example: { courseId: EXAMPLE, title: "Node.js from zero" },
  input: z
    .strictObject({
      ...ofCourse,
      ...updateCourseBasicsRequestSchema.omit({
        version: true,
        category: true,
        difficultyLevel: true,
      }).shape,
    })
    .refine(
      (input) => Object.keys(input).length > 1,
      "Say what to change on the course.",
    ),
  permission: "course.details.update",
  mode: "live",
  look: async (context, { courseId, ...change }) => {
    const now = await readCourse(context, courseId);
    return {
      says: `Change the course "${now.course.title}": ${Object.keys(change).join(", ")}.`,
      live: isOpen(now),
      before: await withFileNames(
        context,
        courseId,
        sameFields(now.course, change),
      ),
      after: await withFileNames(context, courseId, change),
      version: now.course.version,
    };
  },
  calls: ({ courseId, ...change }, { version }) => [
    {
      method: "PATCH",
      path: `/courses/${courseId}/basics`,
      body: { ...change, version },
    },
  ],
});

/** Publish, unpublish, archive: one word of the course changes. */
const statusLook = async (
  context: LookContext,
  courseId: string,
  does: string,
  status: string,
): Promise<Look> => {
  const now = await readCourse(context, courseId);
  if (now.course.status === status)
    throw new AppError(409, "ALREADY_SO", `The course is already ${status}.`);
  return {
    says: `${does} the course "${now.course.title}".`,
    live: isOpen(now),
    before: {
      status: now.course.status,
      lessons: lessonsOf(now).filter((lesson) => lesson.isPublished).length,
    },
    after: { status },
  };
};

const publishCourse = defineAction({
  door,
  action: "publish_course",
  does: "Open a course to learners. With notifyLearners, those who joined get a notice.",
  example: { courseId: EXAMPLE, notifyLearners: false },
  input: z.strictObject({
    ...ofCourse,
    notifyLearners: z.boolean().default(false),
  }),
  permission: "course.publish",
  mode: "confirm",
  look: async (context, { courseId, notifyLearners }) => {
    const look = await statusLook(context, courseId, "Publish", "published");
    const checked = (await context.api.get(
      `/courses/${courseId}/validation`,
    )) as CourseValidationResponse;
    if (!checked.canPublish)
      throw new AppError(
        400,
        "NOT_READY",
        `This course cannot be published yet: ${checked.errors.map((issue) => issue.message).join(" ")}`,
      );
    const now = await readCourse(context, courseId);
    await noImportRunning(context, courseId, lessonsOf(now));
    const content = await withFileNames(
      context,
      courseId,
      contentOfCourse(now),
    );
    return {
      ...look,
      // A draft is edited without a click, so all of it is shown here. Under
      // another name before: an unchanged field is not shown.
      before: { ...look.before, asked: content },
      after: { ...look.after, content },
      ...(notifyLearners
        ? {
            says: `${look.says} Everyone who joined it gets a notice.`,
            warning: "Everyone who joined this course gets a notice.",
          }
        : {}),
    };
  },
  calls: ({ courseId, notifyLearners }) => [
    {
      method: "POST",
      path: `/courses/${courseId}/publish`,
      body: { notifyLearners },
    },
  ],
});

const unpublishCourse = defineAction({
  door,
  action: "unpublish_course",
  does: "Take a course back to draft: nobody can open it, not even who bought it.",
  example: { courseId: EXAMPLE },
  input: z.strictObject(ofCourse),
  permission: "course.unpublish",
  mode: "confirm",
  look: async (context, { courseId }) => ({
    ...(await statusLook(context, courseId, "Unpublish", "draft")),
    warning: "Learners who already have this course can no longer open it.",
  }),
  calls: ({ courseId }) => [
    { method: "POST", path: `/courses/${courseId}/unpublish` },
  ],
});

const archiveCourse = defineAction({
  door,
  action: "archive_course",
  does: "Stop selling a course; learners who have it keep it.",
  example: { courseId: EXAMPLE },
  input: z.strictObject(ofCourse),
  permission: "course.archive",
  mode: "confirm",
  look: async (context, { courseId }) =>
    await statusLook(context, courseId, "Archive", "archived"),
  calls: ({ courseId }) => [
    { method: "POST", path: `/courses/${courseId}/archive` },
  ],
});

const notifyLearners = defineAction({
  door,
  action: "notify_learners",
  does: "Send a published course's learners a notice about it.",
  example: { courseId: EXAMPLE },
  input: z.strictObject(ofCourse),
  permission: "course.publish",
  mode: "confirm",
  look: async (context, { courseId }) => {
    const now = await readCourse(context, courseId);
    if (now.course.status !== "published")
      throw new AppError(
        409,
        "COURSE_NOT_PUBLISHED",
        "Publish the course before notifying its learners.",
      );
    return {
      says: `Send everyone who joined "${now.course.title}" a notice about it.`,
      live: true,
      warning: "Everyone who joined this course gets a notice.",
    };
  },
  calls: ({ courseId }) => [
    { method: "POST", path: `/courses/${courseId}/notify-learners` },
  ],
});

const deleteCourse = defineAction({
  door,
  action: "delete_course",
  does: "Move a course to the bin.",
  example: { courseId: EXAMPLE },
  input: z.strictObject(ofCourse),
  permission: "course.delete",
  mode: "confirm",
  removes: true,
  look: async (context, { courseId }) => {
    const now = await readCourse(context, courseId);
    return {
      says: `Delete the course "${now.course.title}" (${now.sections.length} sections, ${lessonsOf(now).length} lessons). It goes to the bin.`,
      live: isOpen(now),
      before: {
        title: now.course.title,
        status: now.course.status,
        lessons: titles(lessonsOf(now)),
      },
      ...(isOpen(now)
        ? { warning: "Learners who have this course can no longer open it." }
        : {}),
    };
  },
  calls: ({ courseId }) => [{ method: "DELETE", path: `/courses/${courseId}` }],
});

const addSection = defineAction({
  door,
  action: "add_section",
  does: "Add a section at the end of a course.",
  example: { courseId: EXAMPLE, title: "Streams" },
  input: z.strictObject({ ...ofCourse, title }),
  permission: "course.curriculum.update",
  mode: "live",
  look: async (context, input) => {
    const now = await readCourse(context, input.courseId);
    return {
      says: `Add the section "${input.title}" ${inCourse(now)}.`,
      live: isOpen(now),
    };
  },
  calls: ({ courseId, title }) => [
    { method: "POST", path: `/courses/${courseId}/sections`, body: { title } },
  ],
});

const editSection = defineAction({
  door,
  action: "edit_section",
  does: "Rename a section.",
  example: { courseId: EXAMPLE, sectionId: EXAMPLE, title: "Streams" },
  input: z.strictObject({ ...ofCourse, sectionId: id, title }),
  permission: "course.curriculum.update",
  mode: "live",
  look: async (context, { courseId, sectionId }) => {
    const now = await readCourse(context, courseId);
    const [section] = sectionsIn(now, [sectionId]);
    return {
      says: `Rename the ${named("section", [section!])} ${inCourse(now)}.`,
      live: isOpen(now),
      before: { title: section!.title },
    };
  },
  calls: ({ courseId, sectionId, title }) => [
    {
      method: "PATCH",
      path: `/courses/${courseId}/sections/${sectionId}`,
      body: { title },
    },
  ],
});

const reorderSections = defineAction({
  door,
  action: "reorder_sections",
  does: "Put a course's sections in a new order; list every section once.",
  example: { courseId: EXAMPLE, orderedSectionIds: [EXAMPLE] },
  input: z.strictObject({
    ...ofCourse,
    orderedSectionIds: z.array(id).min(1).max(500),
  }),
  permission: "course.curriculum.update",
  mode: "live",
  look: async (context, { courseId, orderedSectionIds }) => {
    const now = await readCourse(context, courseId);
    const wanted = sectionsIn(now, orderedSectionIds);
    if (
      new Set(orderedSectionIds).size !== now.sections.length ||
      wanted.length !== now.sections.length
    )
      throw new AppError(
        400,
        "LIST_EVERY_SECTION",
        "List every section of the course once.",
      );
    return {
      says: `Reorder the sections ${inCourse(now)}.`,
      live: isOpen(now),
      before: { order: titles(now.sections) },
      after: { order: titles(wanted) },
      version: now.course.version,
    };
  },
  calls: ({ courseId, orderedSectionIds }, { version }) => [
    {
      method: "POST",
      path: `/courses/${courseId}/sections/reorder`,
      body: { orderedSectionIds, version },
    },
  ],
});

const deleteSection = defineAction({
  door,
  action: "delete_section",
  does: "Delete sections with their lessons (up to 20 at once).",
  example: { courseId: EXAMPLE, sectionIds: [EXAMPLE] },
  input: z.strictObject({ ...ofCourse, sectionIds: idList }),
  permission: "course.curriculum.update",
  mode: "confirm",
  removes: true,
  look: async (context, { courseId, sectionIds }) => {
    const now = await readCourse(context, courseId);
    const sections = sectionsIn(now, sectionIds);
    const lessons = sections.flatMap((section) => section.lessons ?? []);
    return {
      says: `Delete ${named("section", sections)}, with ${lessons.length} lessons, ${inCourse(now)}.`,
      live: isOpen(now),
      before: {
        sections: sections.map((section) => ({
          title: section.title,
          lessons: titles(section.lessons ?? []),
        })),
      },
    };
  },
  calls: ({ courseId, sectionIds }) =>
    sectionIds.map((section) => ({
      method: "DELETE",
      path: `/courses/${courseId}/sections/${section}`,
    })),
  undo: ({ courseId, sectionIds }, answers) =>
    sectionIds.slice(0, answers.length).map((section) => ({
      method: "POST",
      path: `/courses/${courseId}/sections/${section}/restore`,
    })),
});

const restoreSection = defineAction({
  door,
  action: "restore_section",
  does: "Bring back a deleted section with the lessons deleted with it.",
  example: { courseId: EXAMPLE, sectionId: EXAMPLE },
  input: z.strictObject({ ...ofCourse, sectionId: id }),
  permission: "course.curriculum.update",
  mode: "live",
  look: async (context, { courseId, sectionId }) => {
    const now = await readCourse(context, courseId);
    const section = await context.services.deletedPart(
      courseId,
      "section",
      sectionId,
    );
    return {
      says: `Bring back the deleted ${named("section", [section])} ${inCourse(now)}.`,
      live: isOpen(now),
    };
  },
  calls: ({ courseId, sectionId }) => [
    {
      method: "POST",
      path: `/courses/${courseId}/sections/${sectionId}/restore`,
    },
  ],
});

export const COURSE_ACTIONS = [
  createCourse,
  editCourse,
  publishCourse,
  unpublishCourse,
  archiveCourse,
  notifyLearners,
  deleteCourse,
  addSection,
  editSection,
  reorderSections,
  deleteSection,
  restoreSection,
];
