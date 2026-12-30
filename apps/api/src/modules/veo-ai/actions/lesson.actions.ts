/** A course's lessons, what they hold and their files. */
import {
  createCourseLessonRequestSchema,
  createLessonResourceRequestSchema,
  lessonContentKindSchema,
  updateCourseLessonRequestSchema,
  type LessonContentKind,
  type Permission,
} from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { defineAction, type LookContext } from "./action.ts";
import {
  contentOfLessons,
  EXAMPLE,
  id,
  idList,
  inCourse,
  isOpen,
  lessonsIn,
  named,
  noImportRunning,
  ofCourse,
  readCourse,
  resourcesIn,
  sameFields,
  sectionsIn,
  titles,
  withFileNames,
} from "./course-looks.ts";

const door = "courses_change";
const ofLesson = { ...ofCourse, lessonId: id };
const exampleLesson = { courseId: EXAMPLE, lessonId: EXAMPLE };

/** The lesson, and whether learners can see it now. */
async function readLesson(
  context: LookContext,
  { courseId, lessonId }: { courseId: string; lessonId: string },
) {
  const now = await readCourse(context, courseId);
  const lesson = lessonsIn(now, [lessonId])[0]!;
  return {
    now,
    lesson,
    live: isOpen(now) && lesson.isPublished,
    called: `the ${named("lesson", [lesson])} ${inCourse(now)}`,
  };
}

const addLesson = defineAction({
  door,
  action: "add_lesson",
  does: "Add a lesson at the end of a section. In a course learners can open it stays hidden until publish_lesson.",
  example: {
    courseId: EXAMPLE,
    sectionId: EXAMPLE,
    title: "Reading a file",
    contentType: "video" as const,
  },
  input: z.strictObject({
    ...ofCourse,
    sectionId: id,
    ...createCourseLessonRequestSchema.omit({ isPublished: true }).shape,
  }),
  permission: "lesson.create",
  mode: "change",
  look: async (context, { courseId, sectionId, title }) => {
    const now = await readCourse(context, courseId);
    const [section] = sectionsIn(now, [sectionId]);
    return {
      says: `Add the lesson "${title}" to the ${named("section", [section!])} ${inCourse(now)}.`,
      live: isOpen(now),
    };
  },
  calls: ({ courseId, sectionId, ...lesson }, { live }) => [
    {
      method: "POST",
      path: `/courses/${courseId}/sections/${sectionId}/lessons`,
      body: { ...lesson, isPublished: !live },
    },
  ],
});

const editLesson = defineAction({
  door,
  action: "edit_lesson",
  does: "Change a lesson's title, description, kind or picture (the id of an uploaded image).",
  example: { ...exampleLesson, title: "Reading a file" },
  input: z
    .strictObject({
      ...ofLesson,
      ...updateCourseLessonRequestSchema.pick({
        title: true,
        description: true,
        contentType: true,
        thumbnailMediaId: true,
      }).shape,
    })
    .refine(
      (input) => Object.keys(input).length > 2,
      "Say what to change on the lesson.",
    ),
  permission: "lesson.details.update",
  mode: "live",
  look: async (context, input) => {
    const { lesson, live, called } = await readLesson(context, input);
    const { courseId: _course, lessonId: _lesson, ...change } = input;
    // Another kind shows learners what the lesson kept for that kind.
    const kept =
      change.contentType && change.contentType !== lesson.contentType
        ? (lesson.contents?.find(
            (one) => one.contentType === change.contentType,
          ) ?? { mediaId: null, body: null })
        : undefined;
    const opens = kept && { mediaId: kept.mediaId, body: kept.body };
    return {
      says: `Change ${called}: ${Object.keys(change).join(", ")}.`,
      live,
      // Under another name before: an unchanged field is not shown.
      before: await withFileNames(context, input.courseId, {
        ...sameFields(lesson, change),
        ...(opens ? { asked: opens } : {}),
      }),
      after: await withFileNames(context, input.courseId, {
        ...change,
        ...(opens ? { opens } : {}),
      }),
      version: lesson.detailsVersion,
    };
  },
  calls: ({ courseId, lessonId, ...change }, { version }) => [
    {
      method: "PATCH",
      path: `/courses/${courseId}/lessons/${lessonId}`,
      body: { ...change, expectedDetailsVersion: version },
    },
  ],
});

const reorderLessons = defineAction({
  door,
  action: "reorder_lessons",
  does: "Put a section's lessons in a new order; list every one. A lesson of another section moves here.",
  example: {
    courseId: EXAMPLE,
    sectionId: EXAMPLE,
    orderedLessonIds: [EXAMPLE],
  },
  input: z.strictObject({
    ...ofCourse,
    sectionId: id,
    orderedLessonIds: z.array(id).min(1).max(500),
  }),
  permission: "lesson.reorder",
  mode: "live",
  look: async (context, { courseId, sectionId, orderedLessonIds }) => {
    const now = await readCourse(context, courseId);
    const [section] = sectionsIn(now, [sectionId]);
    const wanted = lessonsIn(now, orderedLessonIds);
    const inside = section!.lessons ?? [];
    if (
      new Set(orderedLessonIds).size !== wanted.length ||
      inside.some((lesson) => !orderedLessonIds.includes(lesson.id))
    )
      throw new AppError(
        400,
        "LIST_EVERY_LESSON",
        "List every lesson of the section once.",
      );
    const moved = wanted.filter((lesson) => !inside.includes(lesson));
    return {
      says: `Reorder the lessons of the ${named("section", [section!])} ${inCourse(now)}.${moved.length ? ` Moved here from another section: ${named("lesson", moved)}.` : ""}`,
      live: isOpen(now),
      before: { order: titles(inside) },
      after: { order: titles(wanted) },
      version: now.course.version,
    };
  },
  calls: ({ courseId, sectionId, orderedLessonIds }, { version }) => [
    {
      method: "POST",
      path: `/courses/${courseId}/sections/${sectionId}/lessons/reorder`,
      body: { orderedLessonIds, version },
    },
  ],
});

/** What a lesson holds of one kind, as a person reads it. */
async function contentLook(
  context: LookContext,
  input: { courseId: string; lessonId: string; kind: LessonContentKind },
) {
  const read = await readLesson(context, input);
  const held = read.lesson.contents?.find(
    (content) => content.contentType === input.kind,
  );
  return {
    ...read,
    before: {
      mediaId:
        held?.mediaId ??
        (read.lesson.contentType === input.kind
          ? (read.lesson.contentMediaId ?? null)
          : null),
      body: held?.body ?? null,
    },
  };
}

/** A lesson with no file is finished by opening it, until it gets one. */
const firstFileWarning = (
  lesson: { contentMediaId?: string | null },
  mediaId: string | undefined,
) =>
  mediaId && !lesson.contentMediaId
    ? {
        warning:
          "Learners who already finished this lesson have to do it again: it had no file until now.",
      }
    : {};

const setLessonContent = defineAction({
  door,
  action: "set_lesson_content",
  does: "Give a lesson its video, audio, picture or document: the id of an uploaded file, or a document's Markdown text.",
  example: { ...exampleLesson, kind: "video" as const, mediaId: EXAMPLE },
  input: z
    .strictObject({
      ...ofLesson,
      kind: lessonContentKindSchema,
      mediaId: id.optional(),
      body: z.string().min(1).max(200_000).optional(),
    })
    .refine(
      (input) => input.mediaId !== undefined || input.body !== undefined,
      "Give the file, the text, or both.",
    ),
  permission: "lesson.content.update",
  mode: "live",
  look: async (context, input) => {
    const { lesson, live, called, before } = await contentLook(context, input);
    return {
      says: `Set the ${input.kind} of ${called}.`,
      live,
      before: await withFileNames(context, input.courseId, {
        ...(input.mediaId === undefined ? {} : { mediaId: before.mediaId }),
        ...(input.body === undefined ? {} : { body: before.body }),
      }),
      after: await withFileNames(context, input.courseId, {
        ...(input.mediaId === undefined ? {} : { mediaId: input.mediaId }),
        ...(input.body === undefined ? {} : { body: input.body }),
      }),
      ...firstFileWarning(lesson, input.mediaId),
      version: lesson.detailsVersion,
    };
  },
  calls: ({ courseId, lessonId, kind, mediaId, body }, { version }) => [
    {
      method: "PUT",
      path: `/courses/${courseId}/lessons/${lessonId}/contents/${kind}`,
      body: { mediaId, body, expectedDetailsVersion: version },
    },
  ],
});

const clearLessonContent = defineAction({
  door,
  action: "clear_lesson_content",
  does: "Take a lesson's video, audio, picture or document out of it.",
  example: { ...exampleLesson, kind: "video" as const },
  input: z.strictObject({ ...ofLesson, kind: lessonContentKindSchema }),
  permission: "lesson.content.update",
  mode: "confirm",
  proof: true,
  removes: true,
  look: async (context, input) => {
    const { live, called, before } = await contentLook(context, input);
    if (before.mediaId === null && before.body === null)
      throw new AppError(
        409,
        "ALREADY_SO",
        `This lesson has no ${input.kind}.`,
      );
    return {
      says: `Take the ${input.kind} out of ${called}. This cannot be undone here.`,
      live,
      before,
    };
  },
  calls: ({ courseId, lessonId, kind }) => [
    {
      method: "DELETE",
      path: `/courses/${courseId}/lessons/${lessonId}/contents/${kind}`,
    },
  ],
});

/** One yes-or-no of up to 20 lessons, each saved with only that field. */
function switchLessons<const Action extends string>(spec: {
  action: Action;
  does: string;
  says: string;
  permission: Permission;
  field: "isPublished" | "isPreview";
  to?: boolean;
}) {
  const { field } = spec;
  type Input = { courseId: string; lessonIds: string[]; on?: boolean };
  const target = (input: Input) => spec.to ?? input.on ?? true;
  return defineAction<Input>({
    door,
    action: spec.action,
    does: spec.does,
    example: {
      courseId: EXAMPLE,
      lessonIds: [EXAMPLE],
      ...(spec.to === undefined ? { on: true } : {}),
    },
    input: z.strictObject({
      ...ofCourse,
      lessonIds: idList,
      ...(spec.to === undefined ? { on: z.boolean() } : {}),
    }) as z.ZodType<Input>,
    permission: spec.permission,
    mode: "confirm",
    look: async (context, input) => {
      const now = await readCourse(context, input.courseId);
      const lessons = lessonsIn(now, input.lessonIds);
      if (target(input))
        await noImportRunning(context, input.courseId, lessons);
      const line = (value?: boolean) =>
        lessons.map((lesson) => ({
          title: lesson.title,
          [field]: value ?? lesson[field],
        }));
      return {
        says: `${spec.to === undefined && !target(input) ? "End " : ""}${spec.says} ${named("lesson", lessons)} ${inCourse(now)}.`,
        live: isOpen(now),
        before: {
          lessons: line(),
          // What is shown to more people must still be what was asked about.
          ...(target(input) ? { content: contentOfLessons(lessons) } : {}),
        },
        after: { lessons: line(target(input)) },
      };
    },
    calls: (input) =>
      input.lessonIds.map((lesson) => ({
        method: "PATCH",
        path: `/courses/${input.courseId}/lessons/${lesson}`,
        body: { [field]: target(input) },
      })),
  });
}

const publishLesson = switchLessons({
  action: "publish_lesson",
  does: "Show hidden lessons to learners (up to 20 at once).",
  says: "Show learners",
  permission: "lesson.publish",
  field: "isPublished",
  to: true,
});
const hideLesson = switchLessons({
  action: "hide_lesson",
  does: "Hide lessons from learners (up to 20 at once).",
  says: "Hide from learners",
  permission: "lesson.publish",
  field: "isPublished",
  to: false,
});
const setFreePreview = switchLessons({
  action: "set_free_preview",
  does: "Let anyone watch lessons without buying the course, or end that.",
  says: "free preview for",
  permission: "lesson.details.update",
  field: "isPreview",
});

const deleteLesson = defineAction({
  door,
  action: "delete_lesson",
  does: "Delete lessons (up to 20 at once).",
  example: { courseId: EXAMPLE, lessonIds: [EXAMPLE] },
  input: z.strictObject({ ...ofCourse, lessonIds: idList }),
  permission: "lesson.delete",
  mode: "confirm",
  removes: true,
  look: async (context, { courseId, lessonIds }) => {
    const now = await readCourse(context, courseId);
    const lessons = lessonsIn(now, lessonIds);
    return {
      says: `Delete ${named("lesson", lessons)} ${inCourse(now)}.`,
      live: isOpen(now),
      before: { lessons: titles(lessons) },
    };
  },
  calls: ({ courseId, lessonIds }) =>
    lessonIds.map((lesson) => ({
      method: "DELETE",
      path: `/courses/${courseId}/lessons/${lesson}`,
    })),
  undo: ({ courseId, lessonIds }, answers) =>
    lessonIds.slice(0, answers.length).map((lesson) => ({
      method: "POST",
      path: `/courses/${courseId}/lessons/${lesson}/restore`,
    })),
});

const restoreLesson = defineAction({
  door,
  action: "restore_lesson",
  does: "Bring back a deleted lesson.",
  example: exampleLesson,
  input: z.strictObject(ofLesson),
  permission: "lesson.delete",
  mode: "live",
  look: async (context, { courseId, lessonId }) => {
    const now = await readCourse(context, courseId);
    const lesson = await context.services.deletedPart(
      courseId,
      "lesson",
      lessonId,
    );
    return {
      says: `Bring back the deleted ${named("lesson", [lesson])} ${inCourse(now)}.`,
      live: isOpen(now) && lesson.shown,
    };
  },
  calls: ({ courseId, lessonId }) => [
    {
      method: "POST",
      path: `/courses/${courseId}/lessons/${lessonId}/restore`,
    },
  ],
});

const addResource = defineAction({
  door,
  action: "add_resource",
  does: "Attach an uploaded file to a lesson for learners to download.",
  example: { ...exampleLesson, mediaAssetId: EXAMPLE, title: "Slides" },
  input: z.strictObject({
    ...ofLesson,
    ...createLessonResourceRequestSchema.shape,
  }),
  permission: "course.curriculum.update",
  mode: "live",
  look: async (context, input) => {
    const { live, called } = await readLesson(context, input);
    return {
      says: `Add the file "${input.title}" to ${called}.`,
      live,
      after: await withFileNames(context, input.courseId, {
        title: input.title,
        mediaAssetId: input.mediaAssetId,
      }),
    };
  },
  calls: ({ courseId, lessonId, ...file }) => [
    {
      method: "POST",
      path: `/courses/${courseId}/lessons/${lessonId}/resources`,
      body: file,
    },
  ],
});

const removeResource = defineAction({
  door,
  action: "remove_resource",
  does: "Remove files from their lessons (up to 20 at once).",
  example: { courseId: EXAMPLE, resourceIds: [EXAMPLE] },
  input: z.strictObject({ ...ofCourse, resourceIds: idList }),
  permission: "course.curriculum.update",
  mode: "confirm",
  removes: true,
  look: async (context, { courseId, resourceIds }) => {
    const now = await readCourse(context, courseId);
    const files = resourcesIn(now, resourceIds);
    return {
      says: `Remove ${named("file", files)} ${inCourse(now)}.`,
      live: isOpen(now),
      before: { files: files.map(({ title, lesson }) => ({ title, lesson })) },
    };
  },
  calls: ({ courseId, resourceIds }) =>
    resourceIds.map((resource) => ({
      method: "DELETE",
      path: `/courses/${courseId}/resources/${resource}`,
    })),
  undo: ({ courseId, resourceIds }, answers) =>
    resourceIds.slice(0, answers.length).map((resource) => ({
      method: "POST",
      path: `/courses/${courseId}/resources/${resource}/restore`,
    })),
});

const restoreResource = defineAction({
  door,
  action: "restore_resource",
  does: "Bring back a removed file.",
  example: { courseId: EXAMPLE, resourceId: EXAMPLE },
  input: z.strictObject({ ...ofCourse, resourceId: id }),
  permission: "course.curriculum.update",
  mode: "live",
  look: async (context, { courseId, resourceId }) => {
    const now = await readCourse(context, courseId);
    const file = await context.services.deletedPart(
      courseId,
      "resource",
      resourceId,
    );
    return {
      says: `Bring back the removed ${named("file", [file])} ${inCourse(now)}.`,
      live: isOpen(now) && file.shown,
    };
  },
  calls: ({ courseId, resourceId }) => [
    {
      method: "POST",
      path: `/courses/${courseId}/resources/${resourceId}/restore`,
    },
  ],
});

export const LESSON_ACTIONS = [
  addLesson,
  editLesson,
  reorderLessons,
  setLessonContent,
  clearLessonContent,
  publishLesson,
  hideLesson,
  setFreePreview,
  deleteLesson,
  restoreLesson,
  addResource,
  removeResource,
  restoreResource,
];
