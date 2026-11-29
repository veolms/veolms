import { z } from "zod";
import {
  courseNotesOverviewResponseSchema,
  createLearningNoteRequestSchema,
  learningNoteSchema,
  learningNotesListResponseSchema,
  listLearningNotesQuerySchema,
  updateLearningNoteRequestSchema,
} from "@veolms/contracts";
import { errorResponse } from "../../../../lib/errors.ts";
import { jsonResponse } from "../../../../lib/responses.ts";
import type { RoutePlugin } from "../../../../lib/route-plugin.ts";
import { createDiscussionPermissions } from "../shared/discussion.permissions.ts";
import { createNotesController } from "./notes.controller.ts";
import { createNotesRepository } from "./notes.repository.ts";
import { createNotesService } from "./notes.service.ts";
import { perAccount } from "../../../../lib/rate-limits.ts";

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
      config: { rateLimit: perAccount(30, "1 minute") },
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "createLearningNote",
        tags: ["Learning Notes"],
        summary: "Create a private, timestamped, lecture-linked note",
        body: createLearningNoteRequestSchema,
        response: {
          201: jsonResponse("Note created", learningNoteSchema),
          400: errorResponse("Invalid input"),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden - Course access denied"),
          404: errorResponse("Course not found"),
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
      config: { rateLimit: perAccount(120, "1 minute") },
      preHandler: permissions.requireAuthenticated,
      schema: {
        operationId: "updateLearningNote",
        tags: ["Learning Notes"],
        summary: "Update note content or timestamp",
        params: z.object({ noteId: z.uuid() }),
        body: updateLearningNoteRequestSchema,
        response: {
          200: jsonResponse("Note updated", learningNoteSchema),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
          404: errorResponse("Note not found"),
        },
      },
    },
    controller.updateNote,
  );

  // 5. DELETE /notes/:noteId - Delete note
  app.delete(
    "/notes/:noteId",
    {
      config: { rateLimit: perAccount(60, "1 minute") },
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
