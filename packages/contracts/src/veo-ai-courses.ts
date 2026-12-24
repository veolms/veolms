import { z } from "zod";
import {
  courseAccessRuleSchema,
  coursePricingSchema,
  courseSchema,
  courseSettingsSchema,
  deletedCourseSchema,
  linkedCourseItemSchema,
  partialAccessCourseSchema,
} from "./course/course.ts";
import {
  lessonContentKindSchema,
  lessonContentTypeSchema,
  lessonMediaLinkResponseSchema,
} from "./course/lesson-content.ts";
import { lessonNoteStatusSchema } from "./course/lesson-notes.ts";
import { videoJobStatusSchema } from "./media.ts";
import { thingUsesQuerySchema } from "./restore.ts";
import {
  shortLinkPathCheckResponseSchema,
  shortLinkSchema,
} from "./short-links.ts";
import { YOUTUBE_IMPORT_STATUSES } from "./youtube-import.ts";

/**
 * The `courses_read` door (chat-first design, section 4). What an output
 * names is all an AI app gets: no person, and no signed address but
 * `content_link`'s.
 */

const nothing = z.strictObject({});
const courseId = z.uuid();
const ofCourse = z.strictObject({ courseId });
const ofLesson = z.strictObject({ courseId, lessonId: z.uuid() });
const cursor = z.string().min(1).max(2048).optional();
const page = z.strictObject({ cursor });

const pricing = coursePricingSchema.pick({
  pricingType: true,
  price: true,
  salePrice: true,
  currency: true,
  linkedOnly: true,
});
const accessRules = courseAccessRuleSchema.omit({ id: true });
const settings = courseSettingsSchema.omit({ id: true });

export const coursesOpenInputSchema = ofCourse;
export const coursesOpenOutputSchema = z.object({
  course: courseSchema.pick({
    id: true,
    title: true,
    shortDescription: true,
    description: true,
    difficulty: true,
    status: true,
    categoryId: true,
    instructorAlias: true,
    version: true,
    updatedAt: true,
    publishedAt: true,
  }),
  sections: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      lessons: z.array(
        z.object({
          id: z.uuid(),
          title: z.string(),
          kind: lessonContentTypeSchema,
          isPublished: z.boolean(),
          isPreview: z.boolean(),
          durationSeconds: z.number().optional(),
          hasNotes: z.boolean().optional(),
          /** Titles only. */
          resources: z.array(z.string()),
        }),
      ),
    }),
  ),
  accessRules: accessRules.nullable(),
  pricing: pricing.nullable(),
  settings: settings.nullable(),
  includes: z.array(z.object({ id: z.uuid(), text: z.string() })),
});

export const coursesCatalogueInputSchema = page;
export const coursesCatalogueOutputSchema = z.object({
  courses: z.array(
    z.object({
      id: z.uuid(),
      slug: z.string(),
      title: z.string(),
      shortDescription: z.string(),
      price: z.number(),
      salePrice: z.number().nullable(),
      currency: z.string(),
    }),
  ),
  nextCursor: z.string().nullable(),
});

export const coursesPublicPageInputSchema = ofCourse;
export const coursesPublicPageOutputSchema = z.object({
  title: z.string(),
  shortDescription: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  instructorAlias: z.string().nullable().optional(),
  pricing: pricing
    .pick({ price: true, salePrice: true, currency: true })
    .nullable()
    .optional(),
  includes: z.array(z.string()),
  sections: z.array(
    z.object({
      title: z.string(),
      lessons: z.array(z.object({ title: z.string(), isPreview: z.boolean() })),
    }),
  ),
});

const homeCourses = z.object({
  visible: z.boolean(),
  title: z.string(),
  courses: z.array(z.object({ id: z.uuid(), title: z.string() })),
});
export const coursesHomePreviewInputSchema = nothing;
export const coursesHomePreviewOutputSchema = z.object({
  // Not picked from the home page's schemas: those are strict, and would
  // refuse the page's other fields instead of dropping them.
  hero: z.object({
    eyebrow: z.string(),
    headline: z.string(),
    highlightedHeadline: z.string(),
    description: z.string(),
  }),
  festive: z.object({
    enabled: z.boolean(),
    greeting: z.string(),
    message: z.string(),
    couponCode: z.string(),
  }),
  popularCourses: homeCourses,
  freeCourses: homeCourses,
});

export const coursesCheckBeforePublishInputSchema = ofCourse;
export const coursesCheckBeforePublishOutputSchema = z.object({
  ready: z.boolean(),
  problems: z.array(z.object({ message: z.string() })),
});

export const coursesUsesInputSchema = thingUsesQuerySchema.extend({ courseId });

export const coursesLessonContentInputSchema = ofLesson;
export const coursesLessonContentOutputSchema = z.object({
  title: z.string(),
  kind: lessonContentTypeSchema,
  description: z.string().nullable(),
  /** The published notes as text; null when none are published. */
  notes: z.string().nullable(),
  noteQuizzes: z.array(
    z.object({
      quizId: z.uuid(),
      title: z.string(),
      questions: z.array(
        z.object({ prompt: z.string(), options: z.array(z.string()) }),
      ),
    }),
  ),
  hasFile: z.boolean(),
});

export const coursesNotesDraftInputSchema = ofLesson;
export const coursesNotesDraftOutputSchema = z.object({
  draft: z
    .object({
      content: z.string(),
      status: lessonNoteStatusSchema,
      updatedAt: z.string(),
    })
    .nullable(),
});

const noteLink = z.object({ kind: z.enum(["quiz", "lab"]), id: z.uuid() });
export const coursesNotesLinkOptionsInputSchema = ofLesson;
export const coursesNotesLinkOptionsOutputSchema = z.object({
  /** What the lesson's notes may link. */
  options: z.array(noteLink.extend({ title: z.string() })),
  /** What the draft links now; no title when the thing is gone. */
  links: z.array(noteLink.extend({ title: z.string().nullable() })),
});

export const coursesContentLinkInputSchema = ofLesson.extend({
  contentType: lessonContentKindSchema,
});
export const coursesContentLinkOutputSchema = lessonMediaLinkResponseSchema;

export const coursesSettingsInputSchema = ofCourse;
export const coursesSettingsOutputSchema = z.object({
  settings: settings.nullable(),
  /** The hidden mark in the course's videos that tells who copied them. */
  watermark: z.object({
    enabled: z.boolean(),
    locked: z.boolean(),
    available: z.boolean(),
  }),
});

export const coursesAccessAndPriceInputSchema = ofCourse;
export const coursesAccessAndPriceOutputSchema = z.object({
  accessRules: accessRules.nullable(),
  pricing: pricing.nullable(),
  /** Parts of the course sold on their own. */
  parts: z.array(
    partialAccessCourseSchema.pick({
      courseId: true,
      title: true,
      status: true,
      salePrice: true,
      currency: true,
    }),
  ),
  /** Courses that come free with this one. */
  linkedCourses: z.array(
    linkedCourseItemSchema.pick({ courseId: true, title: true, status: true }),
  ),
});

export const coursesIncludeOptionsInputSchema = nothing;
export const coursesIncludeOptionsOutputSchema = z.object({
  options: z.array(z.object({ id: z.uuid(), label: z.string() })),
});

export const coursesCategoriesInputSchema = nothing;
export const coursesCategoriesOutputSchema = z.object({
  categories: z.array(z.object({ id: z.uuid(), categoryName: z.string() })),
});

export const coursesMediaStatusInputSchema = z
  .strictObject({
    mediaId: z.uuid().optional(),
    courseId: courseId.optional(),
    lessonId: z.uuid().optional(),
  })
  .refine(
    (input) =>
      input.mediaId
        ? !input.courseId && !input.lessonId
        : Boolean(input.courseId && input.lessonId),
    { message: "Give mediaId alone, or courseId and lessonId." },
  );
export const coursesMediaStatusOutputSchema = z.object({
  mediaId: z.uuid().nullable(),
  /** Null when the file was never sent for processing. */
  status: videoJobStatusSchema.nullable(),
  percent: z.number().nullable(),
  /** The YouTube page the video was imported from. */
  sourceUrl: z.string().nullable(),
  importStatus: z.enum(YOUTUBE_IMPORT_STATUSES).nullable(),
});

export const coursesUploadStatusInputSchema = z.strictObject({
  mediaId: z.uuid(),
});
export const coursesUploadStatusOutputSchema = z.object({
  partSize: z.number(),
  totalParts: z.number(),
  uploadedCount: z.number(),
});

export const coursesStaticPageStatusInputSchema = ofCourse;
export const coursesStaticPageStatusOutputSchema = z.object({
  status: z.enum(["idle", "queued", "running", "succeeded", "failed"]),
  message: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const coursesBinInputSchema = page;
export const coursesBinOutputSchema = z.object({
  courses: z.array(
    deletedCourseSchema.pick({ id: true, title: true, deletedAt: true }),
  ),
  nextCursor: z.string().nullable(),
});

export const coursesShortLinksInputSchema = z.strictObject({
  check: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("A path to test, such as /nodejs. Left out: every link."),
});
export const coursesShortLinksOutputSchema = z.object({
  links: z
    .array(
      shortLinkSchema
        .pick({
          id: true,
          path: true,
          destination: true,
          mode: true,
          redirectStatus: true,
          isActive: true,
          visitCount: true,
        })
        .extend({ createdByStaffName: z.string().nullable() }),
    )
    .nullable(),
  check: shortLinkPathCheckResponseSchema.nullable(),
});
