import { z } from "zod";

import {
  codingEntrySchema,
  codingExerciseKindSchema,
  codingFilePathSchema,
} from "./coding-practice.ts";

/**
 * `GET <site>/editor/site.json`: where the website's API is. A deployed site
 * keeps its API on another origin, so the extension asks the site (and never
 * a link) before it sends anything to it. Either an absolute address ending
 * in `/v1` (https; http only for localhost and 127.0.0.1, as for a site; no
 * credentials, query or fragment) or, for a site that serves its API on its
 * own origin, a path such as `/v1` that the extension reads against the site.
 */
export const editorSiteInfoSchema = z.object({
  apiBaseUrl: z
    .string()
    .max(2000)
    .refine((value) => {
      if (value.startsWith("/")) {
        return /^\/(?:(?!\.+\/)[A-Za-z0-9._~-]+\/)*v1$/u.test(value);
      }
      let url: URL;
      try {
        url = new URL(value);
      } catch {
        return false;
      }
      const local =
        url.hostname === "localhost" || url.hostname === "127.0.0.1";
      return (
        (url.protocol === "https:" || (url.protocol === "http:" && local)) &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        url.pathname.endsWith("/v1") &&
        value === `${url.origin}${url.pathname}`
      );
    }, "Not an API address."),
});
export type EditorSiteInfo = z.infer<typeof editorSiteInfoSchema>;

/**
 * The one-use value the extension puts on `/editor/connect?state=…` and gets
 * back in the sign-in link, so only a sign-in it started is taken without asking.
 */
export const editorSignInStateSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{16,128}$/u);

/** Editor (VS Code) sign-in: the website hands a short code to the editor. */
export const editorHandoffResponseSchema = z.object({ code: z.string() });
export type EditorHandoffResponse = z.infer<typeof editorHandoffResponseSchema>;

export const editorExchangeRequestSchema = z.object({
  code: z.string().min(1),
});
export type EditorExchangeRequest = z.infer<typeof editorExchangeRequestSchema>;

export const editorExchangeResponseSchema = z.object({
  token: z.string(),
  /** The token's id, to sign it out later. */
  tokenId: z.string(),
  user: z.object({ id: z.string(), name: z.string() }),
});
export type EditorExchangeResponse = z.infer<
  typeof editorExchangeResponseSchema
>;

export const editorEmbedCodeResponseSchema = z.object({ code: z.string() });
export type EditorEmbedCodeResponse = z.infer<
  typeof editorEmbedCodeResponseSchema
>;

export const editorTokenParamsSchema = z.object({
  id: z.uuid().describe("The editor token to sign out."),
});

/** The address the editor loads in its embedded page. */
export const editorEmbedQuerySchema = z.object({
  code: z.string().min(1).max(200),
  next: z.string().max(2000),
});
export type EditorEmbedQuery = z.infer<typeof editorEmbedQuerySchema>;
export type EditorTokenParams = z.infer<typeof editorTokenParamsSchema>;

/** One course in the extension's tree. */
export const editorCourseSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  slug: z.string(),
  /**
   * Lessons watched to the end, of the published ones: the outline's own
   * count. Optional only so an older server's list still parses.
   */
  progress: z
    .object({
      done: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
    })
    .optional(),
  /**
   * False only when the course surely has no published lab. In the course
   * list; absent in an outline and from an older server.
   */
  hasLabs: z.boolean().optional(),
});
export type EditorCourse = z.infer<typeof editorCourseSchema>;

/** The courses the signed-in learner holds, for the tree's top level. */
export const editorCoursesSchema = z.object({
  courses: z.array(editorCourseSchema),
});
export type EditorCourses = z.infer<typeof editorCoursesSchema>;

export const editorCourseParamsSchema = z.object({
  courseId: z.uuid().describe("The course to read the outline of."),
});
export type EditorCourseParams = z.infer<typeof editorCourseParamsSchema>;

/** One lab on a lesson, as the extension's tree lists it. */
export const editorOutlineLabSchema = z.object({
  assignmentId: z.uuid(),
  title: z.string(),
  kind: codingExerciseKindSchema,
  /** Passed at least once. */
  done: z.boolean(),
});
export type EditorOutlineLab = z.infer<typeof editorOutlineLabSchema>;

export const editorOutlineLessonSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  /** The lesson's number in the course, as text: the end of its web address. */
  slug: z.string(),
  /** The learner cannot open it (the player refuses it). */
  locked: z.boolean(),
  /** Why, when locked: `not_in_access`, the lesson is outside what they hold. */
  lockReason: z.string().nullable(),
  /** Watched to the end, as the course's progress counts it. */
  done: z.boolean(),
  /** Has published notes. */
  hasNotes: z.boolean(),
  /** The quiz the learner may take on this lesson; null when none or locked. */
  quizAssignmentId: z.uuid().nullable(),
  /**
   * The published labs on this lesson, `[]` when locked or none. Optional only
   * so an older server's outline still parses; the server always sends it.
   */
  labs: z.array(editorOutlineLabSchema).optional(),
});

/** A course's sections and lessons, as the extension's tree shows them. */
export const editorOutlineSchema = z.object({
  course: editorCourseSchema,
  sections: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      lessons: z.array(editorOutlineLessonSchema),
    }),
  ),
  /**
   * What a learner may post about a lab from the extension, as the course's
   * settings allow. A site from before lab posts leaves it out, and the
   * extension then never asks for them.
   */
  labPosts: z
    .object({ comments: z.boolean(), questions: z.boolean() })
    .optional(),
});
export type EditorOutline = z.infer<typeof editorOutlineSchema>;

export const editorLabParamsSchema = z.object({ assignmentId: z.uuid() });
export type EditorLabParams = z.infer<typeof editorLabParamsSchema>;

export const editorLabFileSchema = z.object({
  path: codingFilePathSchema,
  content: z.string(),
});
export type EditorLabFile = z.infer<typeof editorLabFileSchema>;

/**
 * A lab's files for the extension: the visible starter files and the
 * learner's saved draft. Tests and hidden support files are never in it.
 */
export const editorLabFilesSchema = z.object({
  assignmentId: z.uuid(),
  courseId: z.uuid(),
  lessonId: z.uuid().nullable(),
  title: z.string(),
  kind: z.enum(["function", "node"]),
  entry: codingEntrySchema,
  versionId: z.uuid(),
  editable: z.array(editorLabFileSchema),
  readOnly: z.array(editorLabFileSchema),
  draft: z
    .object({
      versionId: z.uuid(),
      files: z.array(editorLabFileSchema),
      updatedAt: z.string(),
    })
    .nullable(),
});
export type EditorLabFiles = z.infer<typeof editorLabFilesSchema>;

export const editorReadLabFilesResultSchema = z.object({
  files: z.array(editorLabFileSchema),
  ignoredEdits: z.boolean(),
});
export type EditorReadLabFilesResult = z.infer<
  typeof editorReadLabFilesResultSchema
>;

/**
 * `event: learning.changed` on GET /notifications/stream: this learner
 * finished a lesson or submitted a quiz in the course. Read the outline again.
 */
export const EDITOR_LEARNING_CHANGED_EVENT = "learning.changed";
export const editorLearningChangedEventSchema = z.object({
  courseId: z.uuid(),
});
export type EditorLearningChangedEvent = z.infer<
  typeof editorLearningChangedEventSchema
>;
