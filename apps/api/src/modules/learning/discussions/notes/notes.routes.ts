import { z } from "zod";
import {
  courseNotesOverviewResponseSchema,
  createLearningNoteFieldsSchema,
  hasAtMostOneNoteBody,
  hasOneNoteBody,
  learningNoteSchema,
  learningNotesListResponseSchema,
  listLearningNotesQuerySchema,
  updateLearningNoteFieldsSchema,
} from "@veolms/contracts";
import { errorResponse } from "../../../../lib/errors.ts";
import { jsonResponse } from "../../../../lib/responses.ts";
import type { RoutePlugin } from "../../../../lib/route-plugin.ts";
import { createDiscussionPermissions } from "../shared/discussion.permissions.ts";
import { createNotesController } from "./notes.controller.ts";
import { createNotesRepository } from "./notes.repository.ts";
import { createNotesService } from "./notes.service.ts";

/*
 * A note's `doc` is checked by the service (`parseLearnerNoteDoc`: depth,
 * size, then the strict schema), not here: the schema recurses, and must
 * not meet a hostile document before its depth is known. A note's 500,000
 * bytes fit under the default 1 MiB request body.
 */
const createNoteBodySchema = createLearningNoteFieldsSchema
  .extend({ doc: z.unknown().optional() })
  .refine(hasOneNoteBody, {
    message: "Send either content or doc",
    path: ["doc"],
  });

const updateNoteBodySchema = updateLearningNoteFieldsSchema
  .extend({ doc: z.unknown().optional() })
  .refine(hasAtMostOneNoteBody, {
    message: "Send content or doc, not both",
    path: ["doc"],
  });

const NOTE_DOC_DESCRIPTION =
  "Send Markdown `content` or a `doc` written in the notes editor (`lessonNoteDocSchema`), not both. A document may nest blocks 32 levels deep and be up to 500,000 bytes (413 NOTES_TOO_LARGE); the note's `content` is then its Markdown digest. A note keeps the format it was written in (409 NOTE_FORMAT_MISMATCH).";

const notesRoutes: RoutePlugin = async (app, options) => {
  const permissions = createDiscussionPermissions(options);
  const repo = createNotesRepository();
  const service = createNotesService(repo, options.services.storage);
  const controller = createNotesController({
    database: options.database,
    service,
  });

  // 1. GET /notes - List user's notes
  app.get(
    "/notes",
    {
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "listLearningNotes",
        tags: ["Learning Notes"],
        summary: "List private and lecture-linked notes with search",
        querystring: listLearningNotesQuerySchema,
        response: {
          200: jsonResponse(
            "List of user notes",
            learningNotesListResponseSchema,
          ),
          401: errorResponse("Unauthorized"),
        },
      },
    },
    controller.listNotes,
  );

  // 1b. GET /courses/:courseId/notes-overview - Get structured notes overview for course navigation
  app.get(
    "/courses/:courseId/notes-overview",
    {
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "getCourseNotesOverview",
        tags: ["Learning Notes"],
        summary:
          "Get hierarchical course notes organized by section and lesson",
        params: z.object({
          courseId: z.uuid(),
        }),
        response: {
          200: jsonResponse(
            "Hierarchical course notes overview",
            courseNotesOverviewResponseSchema,
          ),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden - Course access denied"),
          404: errorResponse("Course not found"),
        },
      },
    },
    controller.getCourseNotesOverview,
  );

  // 2. POST /notes - Create a new note
  app.post(
    "/notes",
    {
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "createLearningNote",
        tags: ["Learning Notes"],
        summary: "Create a private, timestamped, lecture-linked note",
        description: NOTE_DOC_DESCRIPTION,
        body: createNoteBodySchema,
        response: {
          201: jsonResponse("Note created", learningNoteSchema),
          400: errorResponse(
            "Invalid input, a document that is not a valid note (NOTES_INVALID), or an empty note (NOTE_EMPTY)",
          ),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden - Course access denied"),
          404: errorResponse("Course not found"),
          413: errorResponse(
            "A document larger than 500,000 bytes (NOTES_TOO_LARGE)",
          ),
        },
      },
    },
    controller.createNote,
  );

  // 3. GET /notes/:noteId - Get note
  app.get(
    "/notes/:noteId",
    {
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "getLearningNote",
        tags: ["Learning Notes"],
        summary: "Get note details",
        params: z.object({ noteId: z.uuid() }),
        response: {
          200: jsonResponse("Note details", learningNoteSchema),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
          404: errorResponse("Note not found"),
        },
      },
    },
    controller.getNote,
  );

  // 4. PATCH /notes/:noteId - Update note
  app.patch(
    "/notes/:noteId",
    {
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "updateLearningNote",
        tags: ["Learning Notes"],
        summary: "Update note content or timestamp",
        description: NOTE_DOC_DESCRIPTION,
        params: z.object({ noteId: z.uuid() }),
        body: updateNoteBodySchema,
        response: {
          200: jsonResponse("Note updated", learningNoteSchema),
          400: errorResponse(
            "Invalid input, a document that is not a valid note (NOTES_INVALID), or an empty note (NOTE_EMPTY)",
          ),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
          404: errorResponse("Note not found"),
          409: errorResponse(
            "A document for a Markdown note, or Markdown for a document (NOTE_FORMAT_MISMATCH)",
          ),
          413: errorResponse(
            "A document larger than 500,000 bytes (NOTES_TOO_LARGE)",
          ),
        },
      },
    },
    controller.updateNote,
  );

  // 5. DELETE /notes/:noteId - Delete note
  app.delete(
    "/notes/:noteId",
    {
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "deleteLearningNote",
        tags: ["Learning Notes"],
        summary: "Delete a note",
        params: z.object({ noteId: z.uuid() }),
        response: {
          200: jsonResponse("Note deleted", z.object({ message: z.string() })),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
          404: errorResponse("Note not found"),
        },
      },
    },
    controller.deleteNote,
  );
};

export default notesRoutes;
