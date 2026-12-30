/** A course's notes, "This course includes" card and settings. */
import crypto from "node:crypto";
import {
  createCourseIncludeOptionRequestSchema,
  createCourseIncludeRequestSchema,
  importNotionImageRequestSchema,
  importNotionImageResponseSchema,
  reorderCourseIncludesRequestSchema,
  updateCourseIncludeOptionRequestSchema,
  updateCourseIncludeRequestSchema,
  updateCourseSettingsRequestSchema,
  type CourseForensicWatermark,
  type CourseIncludeOptionsListResponse,
  type LearnerLessonNote,
  type LessonNoteDoc,
  type LessonNoteDraftResponse,
} from "@veolms/contracts";
import { noteMediaIds, notePlainText } from "@veolms/lesson-notes";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { orNull } from "../tools/course-read.tools.ts";
import { defineAction, type LookContext } from "./action.ts";
import {
  EXAMPLE,
  id,
  inCourse,
  isOpen,
  lessonsIn,
  named,
  ofCourse,
  readCourse,
  sameFields,
  type CourseNow,
} from "./course-looks.ts";

const door = "courses_change";
const ofLesson = { ...ofCourse, lessonId: id };
const exampleLesson = { courseId: EXAMPLE, lessonId: EXAMPLE };
type OfLesson = { courseId: string; lessonId: string };
const notesPath = ({ courseId, lessonId }: OfLesson) =>
  `/courses/${courseId}/lessons/${lessonId}/notes`;

/** Each value under these keys, anywhere in the note. */
function valuesIn(doc: LessonNoteDoc, keys: readonly string[]): string[] {
  const found: string[] = [];
  JSON.stringify(doc, (key, value: unknown) => {
    if (keys.includes(key) && typeof value === "string") found.push(value);
    return value;
  });
  return found;
}

/** A note as our page shows it: its words, and what the words do not say. */
const noteLines = (doc: LessonNoteDoc | undefined) => ({
  notes: doc ? notePlainText(doc) : null,
  links: doc ? valuesIn(doc, ["href", "url"]) : [],
  pictures: doc
    ? [
        ...noteMediaIds(doc),
        ...valuesIn(doc, ["svg"]).map(
          (svg) =>
            `drawing ${crypto.createHash("sha256").update(svg).digest("hex").slice(0, 8)}`,
        ),
      ]
    : [],
  quizzesAndLabs: doc ? valuesIn(doc, ["quizId", "assignmentId"]) : [],
});

async function notesLook(context: LookContext, input: OfLesson) {
  const now = await readCourse(context, input.courseId);
  const [lesson] = lessonsIn(now, [input.lessonId]);
  const draft = (await context.api.get(
    `${notesPath(input)}/draft`,
  )) as LessonNoteDraftResponse;
  return {
    live: isOpen(now) && lesson!.isPublished,
    called: `the notes of the ${named("lesson", [lesson!])} ${inCourse(now)}`,
    draft,
  };
}

const importImage = defineAction({
  door,
  action: "notes_import_image",
  does: "Bring one picture from the person's Notion page into ProCodrr, to use in a lesson's notes.",
  example: {
    ...exampleLesson,
    blockId: EXAMPLE,
    source: "attachment:3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11:timers.png",
  },
  input: z.strictObject({
    ...ofLesson,
    ...importNotionImageRequestSchema.shape,
  }),
  permission: "lesson.content.update",
  mode: "change",
  output: importNotionImageResponseSchema,
  answer: ([made]) => made,
  untrusted: true,
  look: async () => ({ says: "Import a picture." }),
  calls: ({ courseId, lessonId, ...picture }) => [
    {
      method: "POST",
      path: `${notesPath({ courseId, lessonId })}/import-image`,
      body: picture,
    },
  ],
});

const publishNotes = defineAction({
  door,
  action: "publish_notes",
  does: "Show learners a lesson's notes as they are saved in the draft.",
  example: exampleLesson,
  input: z.strictObject(ofLesson),
  permission: "lesson.content.update",
  mode: "confirm",
  look: async (context, input) => {
    const { live, called, draft } = await notesLook(context, input);
    const shown = (await orNull(
      ["NOTES_NOT_PUBLISHED", "LESSON_NOT_FOUND", "COURSE_NOT_FOUND"],
      context.api.get(notesPath(input)),
    )) as LearnerLessonNote | null;
    return {
      says: `Publish ${called}.`,
      live,
      before: { ...noteLines(shown?.doc), draftSavedAt: draft.updatedAt },
      after: noteLines(draft.doc),
    };
  },
  calls: (input) => [{ method: "POST", path: `${notesPath(input)}/publish` }],
});

const deleteNotes = defineAction({
  door,
  action: "delete_notes",
  does: "Delete a lesson's notes, the draft and what learners read.",
  example: exampleLesson,
  input: z.strictObject(ofLesson),
  permission: "lesson.content.update",
  mode: "confirm",
  removes: true,
  look: async (context, input) => {
    const { live, called, draft } = await notesLook(context, input);
    return {
      says: `Delete ${called}.`,
      live,
      before: { notes: notePlainText(draft.doc), savedAt: draft.updatedAt },
      after: { notes: null },
    };
  },
  calls: (input) => [{ method: "DELETE", path: `${notesPath(input)}/draft` }],
  undo: (input, [answer]) => {
    const { deletedAt } = (answer ?? {}) as { deletedAt?: string | null };
    return deletedAt
      ? [
          {
            method: "POST",
            path: `${notesPath(input)}/restore`,
            body: { deletedAt },
          },
        ]
      : [];
  },
});

const includesPath = (courseId: string) => `/courses/${courseId}/includes`;
/** One line of the card; 404 for any other. */
function lineIn(now: CourseNow, includeId: string) {
  const line = now.includes?.find((one) => one.id === includeId);
  if (!line)
    throw new AppError(
      404,
      "INCLUDE_NOT_FOUND",
      "This course's card has no line with that id.",
    );
  return line;
}

const addInclude = defineAction({
  door,
  action: "add_include",
  does: 'Add a line to a course\'s "This course includes" card.',
  example: { courseId: EXAMPLE, text: "40 coding exercises" },
  input: z.strictObject({
    ...ofCourse,
    ...createCourseIncludeRequestSchema.shape,
  }),
  permission: "course.details.update",
  mode: "live",
  look: async (context, { courseId, text }) => {
    const now = await readCourse(context, courseId);
    return {
      says: `Add "${text}" to what is included ${inCourse(now)}.`,
      live: isOpen(now),
    };
  },
  calls: ({ courseId, ...line }) => [
    { method: "POST", path: includesPath(courseId), body: line },
  ],
});

const editInclude = defineAction({
  door,
  action: "edit_include",
  does: 'Change a line of a course\'s "This course includes" card.',
  example: { courseId: EXAMPLE, includeId: EXAMPLE, text: "50 exercises" },
  input: z.strictObject({
    ...ofCourse,
    includeId: id,
    ...updateCourseIncludeRequestSchema.shape,
  }),
  permission: "course.details.update",
  mode: "live",
  look: async (context, { courseId, includeId, ...change }) => {
    const now = await readCourse(context, courseId);
    const line = lineIn(now, includeId);
    return {
      says: `Change "${line.text}" in what is included ${inCourse(now)}.`,
      live: isOpen(now),
      before: sameFields(line, change),
    };
  },
  calls: ({ courseId, includeId, ...change }) => [
    {
      method: "PATCH",
      path: `${includesPath(courseId)}/${includeId}`,
      body: change,
    },
  ],
});

const reorderIncludes = defineAction({
  door,
  action: "reorder_includes",
  does: 'Put the lines of a course\'s "This course includes" card in a new order; list every line.',
  example: { courseId: EXAMPLE, orderedIds: [EXAMPLE] },
  input: z.strictObject({
    ...ofCourse,
    ...reorderCourseIncludesRequestSchema.shape,
  }),
  permission: "course.details.update",
  mode: "live",
  look: async (context, { courseId, orderedIds }) => {
    const now = await readCourse(context, courseId);
    if (new Set(orderedIds).size !== (now.includes ?? []).length)
      throw new AppError(
        400,
        "LIST_EVERY_LINE",
        "List every line of the card once.",
      );
    return {
      says: `Reorder what is included ${inCourse(now)}.`,
      live: isOpen(now),
      before: { order: (now.includes ?? []).map((line) => line.text) },
      after: { order: orderedIds.map((one) => lineIn(now, one).text) },
    };
  },
  calls: ({ courseId, orderedIds }) => [
    {
      method: "POST",
      path: `${includesPath(courseId)}/reorder`,
      body: { orderedIds },
    },
  ],
});

const deleteInclude = defineAction({
  door,
  action: "delete_include",
  does: 'Delete a line of a course\'s "This course includes" card.',
  example: { courseId: EXAMPLE, includeId: EXAMPLE },
  input: z.strictObject({ ...ofCourse, includeId: id }),
  permission: "course.details.update",
  mode: "confirm",
  look: async (context, { courseId, includeId }) => {
    const now = await readCourse(context, courseId);
    const { text, detail } = lineIn(now, includeId);
    return {
      says: `Delete "${text}" from what is included ${inCourse(now)}.`,
      live: isOpen(now),
      before: { text, detail },
    };
  },
  calls: ({ courseId, includeId }) => [
    { method: "DELETE", path: `${includesPath(courseId)}/${includeId}` },
  ],
  // Not after a failed delete: the line may be gone by another person's hand.
  undo: ({ courseId, includeId }, answers) =>
    answers.length
      ? [
          {
            method: "POST",
            path: `${includesPath(courseId)}/${includeId}/restore`,
          },
        ]
      : [],
});

/** One of the academy's own ready-made lines. */
async function optionNow({ api }: LookContext, optionId: string) {
  const { items } = (await api.get(
    "/course-include-options",
  )) as CourseIncludeOptionsListResponse;
  const option = items.find((one) => one.id === optionId);
  if (!option)
    throw new AppError(
      404,
      "OPTION_NOT_FOUND",
      "There is no ready-made line with that id.",
    );
  return option;
}
const forStaff = { door, permission: "course.create" } as const;

const addIncludeOption = defineAction({
  ...forStaff,
  action: "add_include_option",
  does: 'Save a ready-made line for the "This course includes" cards.',
  example: { text: "Certificate" },
  input: z.strictObject(createCourseIncludeOptionRequestSchema.shape),
  mode: "change",
  look: async (_context, { text }) => ({ says: `Save the line "${text}".` }),
  calls: (option) => [
    { method: "POST", path: "/course-include-options", body: option },
  ],
});

const editIncludeOption = defineAction({
  ...forStaff,
  action: "edit_include_option",
  does: "Change a ready-made line. Courses that use it keep their words.",
  example: { optionId: EXAMPLE, text: "Certificate" },
  input: z.strictObject({
    optionId: id,
    ...updateCourseIncludeOptionRequestSchema.shape,
  }),
  mode: "change",
  look: async (context, { optionId }) => ({
    says: `Change the line "${(await optionNow(context, optionId)).text}".`,
  }),
  calls: ({ optionId, ...change }) => [
    {
      method: "PATCH",
      path: `/course-include-options/${optionId}`,
      body: change,
    },
  ],
});

const deleteIncludeOption = defineAction({
  ...forStaff,
  action: "delete_include_option",
  does: "Delete a ready-made line. Courses that use it keep it.",
  example: { optionId: EXAMPLE },
  input: z.strictObject({ optionId: id }),
  mode: "confirm",
  proof: true,
  look: async (context, { optionId }) => {
    const { text } = await optionNow(context, optionId);
    return {
      says: `Delete the ready-made line "${text}". This cannot be undone.`,
      before: { text },
    };
  },
  calls: ({ optionId }) => [
    { method: "DELETE", path: `/course-include-options/${optionId}` },
  ],
});

const editSettings = defineAction({
  door,
  action: "edit_settings",
  does: "Change a course's settings: questions, comments, downloads, learners' own notes, certificate, quizzes, language.",
  example: { courseId: EXAMPLE, allowComments: true },
  input: z
    .strictObject({ ...ofCourse, ...updateCourseSettingsRequestSchema.shape })
    .refine(
      (input) => Object.keys(input).length > 1,
      "Say which setting to change.",
    ),
  permission: "course.details.update",
  mode: "live",
  look: async (context, { courseId, ...change }) => {
    const now = await readCourse(context, courseId);
    return {
      says: `Change the settings of the course "${now.course.title}": ${Object.keys(change).join(", ")}.`,
      live: isOpen(now),
      before: sameFields(now.settings ?? {}, change),
    };
  },
  calls: ({ courseId, ...change }) => [
    { method: "PUT", path: `/courses/${courseId}/settings`, body: change },
  ],
});

const setWatermark = defineAction({
  door,
  action: "set_watermark",
  does: "Turn on or off the hidden mark in a course's videos that tells who copied them.",
  example: { courseId: EXAMPLE, enabled: true },
  input: z.strictObject({ ...ofCourse, enabled: z.boolean() }),
  permission: "course.details.update",
  mode: "live",
  look: async (context, { courseId, enabled }) => {
    const now = await readCourse(context, courseId);
    const mark = (await context.api.get(
      `/courses/${courseId}/forensic-watermark`,
    )) as CourseForensicWatermark;
    return {
      says: `Turn the hidden video mark ${enabled ? "on" : "off"} ${inCourse(now)}.`,
      live: isOpen(now),
      before: { enabled: mark.enabled },
    };
  },
  calls: ({ courseId, enabled }) => [
    {
      method: "PUT",
      path: `/courses/${courseId}/forensic-watermark`,
      body: { enabled },
    },
  ],
});

const retryStaticPage = defineAction({
  door,
  action: "retry_static_page",
  does: "Build a course's public page again when the last build failed.",
  example: { courseId: EXAMPLE },
  input: z.strictObject(ofCourse),
  permission: "course.details.update",
  mode: "change",
  perDay: { limit: 5, by: "course" },
  look: async () => ({ says: "Build the public page again." }),
  calls: ({ courseId }) => [
    { method: "POST", path: `/courses/${courseId}/static-page-refresh/retry` },
  ],
});

export const COURSE_EXTRAS_ACTIONS = [
  importImage,
  publishNotes,
  deleteNotes,
  addInclude,
  editInclude,
  reorderIncludes,
  deleteInclude,
  addIncludeOption,
  editIncludeOption,
  deleteIncludeOption,
  editSettings,
  setWatermark,
  retryStaticPage,
];
