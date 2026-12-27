import { z } from "zod";
import {
  createCourseSectionRequestSchema,
  updateCourseSectionRequestSchema,
  reorderSectionsRequestSchema,
  createCourseLessonRequestSchema,
  updateCourseLessonRequestSchema,
  reorderLessonsRequestSchema,
  createLessonResourceRequestSchema,
  importNotionImageRequestSchema,
  importNotionImageResponseSchema,
  lessonNoteDraftResponseSchema,
  restoreNotesRequestSchema,
  restoreResultSchema,
  noteLinkOptionsSchema,
  noteLinksSchema,
  lessonResourceSchema,
  lessonContentKindSchema,
  lessonContentsResponseSchema,
  lessonMediaLinkResponseSchema,
  setLessonContentRequestSchema,
  type Permission,
  type UpdateCourseLessonRequest,
} from "@veolms/contracts";
import { normalizeIP } from "@fastify/rate-limit";
import type { FastifyRequest } from "fastify";

import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";

import { createCoursesContext } from "../shared/courses.context.ts";
import { createCurriculumController } from "./curriculum.controller.ts";
import {
  createCurriculumService,
  lessonUpdatePermissions as lessonUpdatePermissionsFor,
} from "./curriculum.service.ts";

/** The permissions a lesson PATCH needs (`lessonUpdatePermissions`). */
function lessonUpdatePermissions(request: FastifyRequest): Permission[] {
  return lessonUpdatePermissionsFor(
    (request.body ?? {}) as UpdateCourseLessonRequest,
  );
}
import { createLessonNotesController } from "../notes/lesson-notes.controller.ts";
import { createLessonNotesService } from "../notes/lesson-notes.service.ts";

/**
 * A notes save is checked by the service (nesting, then size, then the
 * strict schema), not here: the schema recurses, and must not meet a
 * hostile document before its depth is known.
 */
const saveLessonNoteBodySchema = z.object({
  doc: z.unknown(),
  expectedUpdatedAt: z.iso.datetime().nullable().optional(),
});

/** A note may be 1,500,000 bytes; the default 1 MB body would refuse it first. */
const NOTES_BODY_LIMIT = 2 * 1024 * 1024;

/**
 * Each import fetches up to 10 MB from Notion for up to 10 s: a paste of a
 * long page sends one per picture, so the cap is per person, not per address.
 */
const IMPORT_IMAGE_RATE_LIMIT = {
  max: 120,
  timeWindow: "1 minute",
  hook: "preHandler",
  keyGenerator: (request: FastifyRequest) =>
    request.user?.id ?? normalizeIP(request.ip),
} as const;

const curriculumRoutes: RoutePlugin = async (app, options) => {
  const ctx = createCoursesContext(options);
  const service = createCurriculumService({
    database: options.database,
    services: options.services,
  });
  const controller = createCurriculumController({ service });
  const notes = createLessonNotesController({
    service: createLessonNotesService({
      database: options.database,
      services: options.services,
      lessons: service,
    }),
  });
  const notesParams = z.object({ id: z.uuid(), lessonId: z.uuid() });

  app.get(
    "/courses/:id/lessons/:lessonId/notes/draft",
    {
      schema: {
        operationId: "getLessonNoteDraft",
        tags: ["Course Curriculum"],
        summary: "The lesson notes the owner is editing",
        description:
          "The draft, whether it has changes learners do not see yet (status `draft`) and when it was last published. `updatedAt` is sent back with the next save. Never cached.",
        params: notesParams,
        response: {
          200: jsonResponse("The draft", lessonNoteDraftResponseSchema),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse(
            "No such lesson, or it has no notes (NOTES_NOT_FOUND)",
          ),
        },
      },
      preHandler: ctx.authorize("lesson.content.update", "lesson"),
    },
    notes.getDraft,
  );

  app.put(
    "/courses/:id/lessons/:lessonId/notes/draft",
    {
      bodyLimit: NOTES_BODY_LIMIT,
      schema: {
        operationId: "saveLessonNoteDraft",
        tags: ["Course Curriculum"],
        summary: "Save the lesson notes draft",
        description:
          "Saves the draft; learners keep reading the published copy until it is published. The document (`lessonNoteDocSchema`) may nest blocks 32 levels deep and be up to 1,500,000 bytes; every picture is an uploaded image the saver may use. With `expectedUpdatedAt`, a draft saved since is not overwritten (409 NOTES_CHANGED); `null` means no notes existed yet.",
        params: notesParams,
        body: saveLessonNoteBodySchema,
        response: {
          200: jsonResponse("The saved draft", lessonNoteDraftResponseSchema),
          400: errorResponse(
            "Not a valid note (NOTES_INVALID), or a picture the saver may not use (INVALID_MEDIA)",
          ),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Lesson not found"),
          409: errorResponse("Saved somewhere else since (NOTES_CHANGED)"),
          413: errorResponse("Larger than 1,500,000 bytes (NOTES_TOO_LARGE)"),
        },
      },
      preHandler: ctx.authorize("lesson.content.update", "lesson"),
    },
    notes.saveDraft,
  );

  app.delete(
    "/courses/:id/lessons/:lessonId/notes/draft",
    {
      schema: {
        operationId: "deleteLessonNotes",
        tags: ["Course Curriculum"],
        summary: "Remove the lesson notes",
        description:
          "Removes the draft and the published copy: learners no longer see notes on the lesson. Succeeds when there are none. The notes are kept so Restore can bring them back.",
        params: notesParams,
        response: {
          200: jsonResponse(
            "Notes removed; `deletedAt` is what Restore needs (null when there were none)",
            z.object({
              success: z.literal(true),
              deletedAt: z.iso.datetime().nullable(),
            }),
          ),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Lesson not found"),
        },
      },
      preHandler: ctx.authorize("lesson.content.update", "lesson"),
    },
    notes.deleteNotes,
  );

  app.post(
    "/courses/:id/lessons/:lessonId/notes/restore",
    {
      schema: {
        operationId: "restoreLessonNotes",
        tags: ["Course Curriculum"],
        summary: "Bring back removed lesson notes",
        description:
          "Brings back the draft and the published copy removed at `deletedAt` (as the delete answered). Notes written since are new notes and are not restored over (409 CHANGED_SINCE).",
        params: notesParams,
        body: restoreNotesRequestSchema,
        response: {
          200: jsonResponse("Notes restored", restoreResultSchema),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse(
            "No such lesson, or it has no removed notes (NOTES_NOT_FOUND)",
          ),
          409: errorResponse(
            "Notes were written since the delete (CHANGED_SINCE)",
          ),
        },
      },
      preHandler: ctx.authorize("lesson.content.update", "lesson"),
    },
    notes.restoreNotes,
  );

  app.post(
    "/courses/:id/lessons/:lessonId/notes/publish",
    {
      schema: {
        operationId: "publishLessonNotes",
        tags: ["Course Curriculum"],
        summary: "Publish the lesson notes draft",
        description: "Learners now read the draft as it is saved.",
        params: notesParams,
        response: {
          200: jsonResponse(
            "The published notes",
            lessonNoteDraftResponseSchema,
          ),
          400: errorResponse(
            "The saved draft is no longer valid (NOTES_INVALID), or a quiz or lab it links to cannot be shown (NOTE_LINK_INVALID, one issue per block)",
          ),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse(
            "No such lesson, or it has no notes (NOTES_NOT_FOUND)",
          ),
        },
      },
      preHandler: ctx.authorize("lesson.content.update", "lesson"),
    },
    notes.publish,
  );

  app.get(
    "/courses/:id/lessons/:lessonId/notes/link-options",
    {
      schema: {
        operationId: "getLessonNoteLinkOptions",
        tags: ["Course Curriculum"],
        summary: "Quizzes and labs a lesson's notes can point at",
        description:
          "Published quizzes anyone on staff made that no lesson grades, have only choice questions and at most 5 questions; and this lesson's published labs. Never cached.",
        params: notesParams,
        response: {
          200: jsonResponse("What the pickers offer", noteLinkOptionsSchema),
          403: errorResponse("Forbidden - not permitted"),
        },
      },
      preHandler: ctx.authorize("lesson.content.update", "lesson"),
    },
    notes.linkOptions,
  );

  app.get(
    "/courses/:id/lessons/:lessonId/notes/links",
    {
      schema: {
        operationId: "getLessonNoteLinks",
        tags: ["Course Curriculum"],
        summary: "The cards for the quizzes and labs a draft points at",
        description:
          "Title, size or kind and a problem (or null) for each id, in the order asked; a repeated id is a duplicate from its second appearance. Ids are comma-separated, at most 10 per list.",
        params: notesParams,
        querystring: z.object({
          quizIds: z.string().max(400).optional(),
          assignmentIds: z.string().max(400).optional(),
        }),
        response: {
          200: jsonResponse("The cards", noteLinksSchema),
          400: errorResponse("Too many ids, or one is not an id"),
          403: errorResponse("Forbidden - not permitted"),
        },
      },
      preHandler: ctx.authorize("lesson.content.update", "lesson"),
    },
    notes.links,
  );

  app.post(
    "/courses/:id/lessons/:lessonId/notes/import-image",
    {
      schema: {
        operationId: "importNotionNoteImage",
        tags: ["Course Curriculum"],
        summary: "Fetch a picture of a Notion paste",
        description:
          "For a page shared to the web: the server builds the address from the source (an attachment, a built-in Notion icon, or https on Notion hosts), follows at most 3 redirects to Notion hosts, and reads at most 10 MB within 10 seconds. An SVG is answered as text and not stored; a PNG, JPEG, GIF or WebP is stored as the owner's protected media.",
        params: notesParams,
        body: importNotionImageRequestSchema,
        response: {
          200: jsonResponse("The picture", importNotionImageResponseSchema),
          400: errorResponse("Not a Notion picture source"),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Lesson not found"),
          422: errorResponse(
            "Notion did not give the picture (NOTION_IMAGE_UNAVAILABLE), it is not a picture we keep (NOTION_IMAGE_NOT_SUPPORTED), or it is too large (NOTION_IMAGE_TOO_LARGE)",
          ),
        },
      },
      preHandler: ctx.authorize("lesson.content.update", "lesson"),
      config: { rateLimit: IMPORT_IMAGE_RATE_LIMIT },
    },
    notes.importImage,
  );

  app.post(
    "/courses/:id/sections",
    {
      schema: {
        operationId: "createCourseSection",
        tags: ["Course Curriculum"],
        summary: "Create a new curriculum section",
        params: z.object({ id: z.uuid() }),
        body: createCourseSectionRequestSchema,
        response: {
          201: jsonResponse(
            "Section created",
            z.object({ id: z.uuid(), title: z.string() }),
          ),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Course not found"),
        },
      },
      preHandler: ctx.authorize("course.curriculum.update", "course"),
    },
    controller.createCourseSection,
  );

  app.patch(
    "/courses/:id/sections/:sectionId",
    {
      schema: {
        operationId: "updateCourseSection",
        tags: ["Course Curriculum"],
        summary: "Update curriculum section fields",
        params: z.object({ id: z.uuid(), sectionId: z.uuid() }),
        body: updateCourseSectionRequestSchema,
        response: {
          200: jsonResponse(
            "Section updated",
            z.object({ success: z.boolean() }),
          ),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Section not found"),
        },
      },
      preHandler: ctx.authorize("course.curriculum.update", "course"),
    },
    controller.updateCourseSection,
  );

  app.delete(
    "/courses/:id/sections/:sectionId",
    {
      schema: {
        operationId: "deleteCourseSection",
        tags: ["Course Curriculum"],
        summary: "Soft delete a section and all its lessons/resources",
        params: z.object({ id: z.uuid(), sectionId: z.uuid() }),
        response: {
          200: jsonResponse(
            "Section deleted",
            z.object({ success: z.boolean() }),
          ),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Section not found"),
        },
      },
      preHandler: ctx.authorize("course.curriculum.update", "course"),
    },
    controller.deleteCourseSection,
  );

  app.post(
    "/courses/:id/sections/:sectionId/restore",
    {
      schema: {
        operationId: "restoreCourseSection",
        tags: ["Course Curriculum"],
        summary: "Bring back a deleted section",
        description:
          "Brings back the section with the lessons and resources deleted together with it, not ones removed before. A section that is not deleted is left as it is.",
        params: z.object({ id: z.uuid(), sectionId: z.uuid() }),
        response: {
          200: jsonResponse("Restored", restoreResultSchema),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Section not found"),
          409: errorResponse("The course is deleted (PARENT_DELETED)"),
        },
      },
      preHandler: ctx.authorize("course.curriculum.update", "course"),
    },
    controller.restoreCourseSection,
  );

  app.post(
    "/courses/:id/sections/reorder",
    {
      schema: {
        operationId: "reorderCourseSections",
        tags: ["Course Curriculum"],
        summary: "Update order of sections",
        params: z.object({ id: z.uuid() }),
        body: reorderSectionsRequestSchema,
        response: {
          200: jsonResponse(
            "Sections reordered",
            z.object({ success: z.boolean() }),
          ),
          400: errorResponse("Invalid section list"),
          403: errorResponse("Forbidden - not permitted"),
          409: errorResponse("Optimistic lock conflict"),
        },
      },
      preHandler: ctx.authorize("course.curriculum.update", "course"),
    },
    controller.reorderCourseSections,
  );

  app.post(
    "/courses/:id/sections/:sectionId/lessons",
    {
      schema: {
        operationId: "createCourseLesson",
        tags: ["Course Curriculum"],
        summary: "Create a new curriculum lesson",
        params: z.object({ id: z.uuid(), sectionId: z.uuid() }),
        body: createCourseLessonRequestSchema,
        response: {
          201: jsonResponse("Lesson created", z.object({ id: z.uuid() })),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Section not found"),
        },
      },
      preHandler: ctx.authorize("lesson.create", "course"),
    },
    controller.createCourseLesson,
  );

  app.patch(
    "/courses/:id/lessons/:lessonId",
    {
      schema: {
        operationId: "updateCourseLesson",
        tags: ["Course Curriculum"],
        summary: "Update curriculum lesson fields",
        params: z.object({ id: z.uuid(), lessonId: z.uuid() }),
        body: updateCourseLessonRequestSchema,
        response: {
          200: jsonResponse(
            "Lesson details updated",
            z.object({
              success: z.boolean(),
              detailsVersion: z.number().int(),
            }),
          ),
          202: jsonResponse(
            "Video processing accepted",
            z.object({
              success: z.boolean(),
              detailsVersion: z.number().int(),
            }),
          ),
          400: errorResponse("Invalid media asset or type mismatch"),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Lesson not found"),
          409: errorResponse(
            "The lesson was saved since this copy (LESSON_CHANGED)",
          ),
        },
      },
      preHandler: ctx.authorizeEach(lessonUpdatePermissions, "lesson"),
    },
    controller.updateCourseLesson,
  );

  app.put(
    "/courses/:id/lessons/:lessonId/contents/:contentType",
    {
      schema: {
        operationId: "setLessonContent",
        tags: ["Course Curriculum"],
        summary: "Set what one kind of a lesson holds",
        description:
          "A lesson holds one piece of content per kind (video, audio, image, document) and shows learners the kind selected as its content type. This sets one kind's file, and a document's text; a field left out is kept and null clears it. Content left empty is removed. When the kind is the selected one, the lesson's media follows.",
        params: z.object({
          id: z.uuid(),
          lessonId: z.uuid(),
          contentType: lessonContentKindSchema,
        }),
        body: setLessonContentRequestSchema,
        response: {
          200: jsonResponse(
            "The lesson's contents",
            lessonContentsResponseSchema,
          ),
          202: jsonResponse(
            "The lesson's contents; the new video is being processed",
            lessonContentsResponseSchema,
          ),
          400: errorResponse("Wrong file for this kind, or not uploaded"),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Lesson not found"),
          409: errorResponse(
            "The lesson was saved since this copy (LESSON_CHANGED)",
          ),
        },
      },
      preHandler: ctx.authorize("lesson.content.update", "lesson"),
    },
    controller.setLessonContent,
  );

  app.delete(
    "/courses/:id/lessons/:lessonId/contents/:contentType",
    {
      schema: {
        operationId: "clearLessonContent",
        tags: ["Course Curriculum"],
        summary: "Remove what one kind of a lesson holds",
        description:
          "Detaches the kind's file (kept in the media library) and a document's text. The lesson keeps its selected kind; it shows nothing until that kind is filled again.",
        params: z.object({
          id: z.uuid(),
          lessonId: z.uuid(),
          contentType: lessonContentKindSchema,
        }),
        response: {
          200: jsonResponse(
            "The lesson's contents",
            lessonContentsResponseSchema,
          ),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Lesson not found"),
        },
      },
      preHandler: ctx.authorize("lesson.content.update", "lesson"),
    },
    controller.clearLessonContent,
  );

  app.get(
    "/courses/:id/lessons/:lessonId/contents/:contentType/link",
    {
      schema: {
        operationId: "getLessonContentLink",
        tags: ["Course Curriculum"],
        summary: "A short-lived address of one kind's file, to preview it",
        description:
          "For the lesson's editor: an address of the file one kind holds (whether or not it is the kind learners are shown), signed by storage and working for 15 minutes. Never cached.",
        params: z.object({
          id: z.uuid(),
          lessonId: z.uuid(),
          contentType: lessonContentKindSchema,
        }),
        response: {
          200: jsonResponse(
            "The file's address",
            lessonMediaLinkResponseSchema,
          ),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("No such lesson, or the kind holds no file"),
        },
      },
      preHandler: ctx.authorize("lesson.content.update", "lesson"),
    },
    controller.getLessonContentLink,
  );

  app.delete(
    "/courses/:id/lessons/:lessonId",
    {
      schema: {
        operationId: "deleteCourseLesson",
        tags: ["Course Curriculum"],
        summary: "Soft delete a lesson",
        params: z.object({ id: z.uuid(), lessonId: z.uuid() }),
        response: {
          200: jsonResponse(
            "Lesson deleted",
            z.object({ success: z.boolean() }),
          ),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Lesson not found"),
        },
      },
      preHandler: ctx.authorize("lesson.delete", "lesson"),
    },
    controller.deleteCourseLesson,
  );

  app.post(
    "/courses/:id/lessons/:lessonId/restore",
    {
      schema: {
        operationId: "restoreCourseLesson",
        tags: ["Course Curriculum"],
        summary: "Bring back a deleted lesson",
        description:
          "Brings back the lesson with the resources deleted together with it, not ones removed before. Refused while its section or course is deleted. A lesson that is not deleted is left as it is.",
        params: z.object({ id: z.uuid(), lessonId: z.uuid() }),
        response: {
          200: jsonResponse("Restored", restoreResultSchema),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Lesson not found"),
          409: errorResponse(
            "The section or course is deleted (PARENT_DELETED)",
          ),
        },
      },
      preHandler: ctx.authorize("lesson.delete", "lesson"),
    },
    controller.restoreCourseLesson,
  );

  app.post(
    "/courses/:id/sections/:sectionId/lessons/reorder",
    {
      schema: {
        operationId: "reorderSectionLessons",
        tags: ["Course Curriculum"],
        summary:
          "Set the order of a section's lessons; a lesson of another section of the course moves into it",
        params: z.object({ id: z.uuid(), sectionId: z.uuid() }),
        body: reorderLessonsRequestSchema,
        response: {
          200: jsonResponse(
            "Lessons reordered",
            z.object({ success: z.boolean() }),
          ),
          400: errorResponse("Invalid lesson list"),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Section not found"),
          409: errorResponse("Optimistic lock conflict"),
        },
      },
      preHandler: ctx.authorize("lesson.reorder", "course"),
    },
    controller.reorderSectionLessons,
  );

  app.post(
    "/courses/:id/lessons/:lessonId/resources",
    {
      schema: {
        operationId: "addLessonResource",
        tags: ["Course Curriculum"],
        summary: "Attach resource to lesson",
        params: z.object({ id: z.uuid(), lessonId: z.uuid() }),
        body: createLessonResourceRequestSchema,
        response: {
          201: jsonResponse("Resource added", lessonResourceSchema),
          400: errorResponse("Invalid media asset"),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Lesson not found"),
          409: errorResponse("Media asset is not ready"),
        },
      },
      preHandler: ctx.authorize("course.curriculum.update", "course"),
    },
    controller.addLessonResource,
  );

  app.delete(
    "/courses/:id/resources/:resourceId",
    {
      schema: {
        operationId: "removeLessonResource",
        tags: ["Course Curriculum"],
        summary: "Remove resource from lesson",
        params: z.object({ id: z.uuid(), resourceId: z.uuid() }),
        response: {
          200: jsonResponse(
            "Resource removed",
            z.object({ success: z.boolean() }),
          ),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Resource not found"),
        },
      },
      preHandler: ctx.authorize("course.curriculum.update", "course"),
    },
    controller.removeLessonResource,
  );

  app.post(
    "/courses/:id/resources/:resourceId/restore",
    {
      schema: {
        operationId: "restoreLessonResource",
        tags: ["Course Curriculum"],
        summary: "Bring back a removed resource",
        description:
          "Refused while its lesson or course is deleted. A resource that is not removed is left as it is.",
        params: z.object({ id: z.uuid(), resourceId: z.uuid() }),
        response: {
          200: jsonResponse("Restored", restoreResultSchema),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Resource not found"),
          409: errorResponse(
            "The lesson or course is deleted (PARENT_DELETED)",
          ),
        },
      },
      preHandler: ctx.authorize("course.curriculum.update", "course"),
    },
    controller.restoreLessonResource,
  );
};

export default curriculumRoutes;
