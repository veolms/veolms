import type { FastifyReply, FastifyRequest } from "fastify";
import type { DatabaseExecutor } from "@veolms/database";
import type {
  ImportLearnerNoteImageRequest,
  ListLearningNotesQuery,
} from "@veolms/contracts";
import { discussionActor } from "../shared/discussion.access.ts";
import type {
  CreateNoteInput,
  NotesService,
  UpdateNoteInput,
} from "./notes.service.ts";

/** The body of a new note; `doc` is passed on unchecked, for the service. */
type CreateNoteBody = Omit<CreateNoteInput, "userId" | "roles">;

export interface NotesController {
  createNote(
    request: FastifyRequest<{ Body: CreateNoteBody }>,
    reply: FastifyReply,
  ): Promise<void>;

  getNote(
    request: FastifyRequest<{ Params: { noteId: string } }>,
    reply: FastifyReply,
  ): Promise<void>;

  listNotes(
    request: FastifyRequest<{ Querystring: ListLearningNotesQuery }>,
    reply: FastifyReply,
  ): Promise<void>;

  getCourseNotesOverview(
    request: FastifyRequest<{ Params: { courseId: string } }>,
    reply: FastifyReply,
  ): Promise<void>;

  updateNote(
    request: FastifyRequest<{
      Params: { noteId: string };
      Body: UpdateNoteInput;
    }>,
    reply: FastifyReply,
  ): Promise<void>;

  deleteNote(
    request: FastifyRequest<{ Params: { noteId: string } }>,
    reply: FastifyReply,
  ): Promise<void>;

  importImage(
    request: FastifyRequest<{ Body: ImportLearnerNoteImageRequest }>,
    reply: FastifyReply,
  ): Promise<void>;
}

export function createNotesController({
  database,
  service,
}: {
  database: DatabaseExecutor;
  service: NotesService;
}): NotesController {
  return {
    async createNote(request, reply) {
      const user = request.user!;
      const body = request.body;

      const note = await service.createNote(database, {
        ...body,
        userId: user.id,
        roles: user.roles,
      });

      await reply.status(201).send(note);
    },

    async getNote(request, reply) {
      const user = request.user!;
      const { noteId } = request.params;

      const note = await service.getNote(
        database,
        noteId,
        discussionActor(user),
      );
      await reply.status(200).send(note);
    },

    async listNotes(request, reply) {
      const user = request.user!;
      const query = request.query;

      const result = await service.listNotes(
        database,
        discussionActor(user),
        query,
      );
      await reply.status(200).send(result);
    },

    async getCourseNotesOverview(request, reply) {
      const user = request.user!;
      const { courseId } = request.params;

      const result = await service.getCourseNotesOverview(
        database,
        courseId,
        discussionActor(user),
      );
      await reply.status(200).send(result);
    },

    async updateNote(request, reply) {
      const user = request.user!;
      const { noteId } = request.params;
      const body = request.body;

      const updated = await service.updateNote(
        database,
        noteId,
        discussionActor(user),
        body,
      );
      await reply.status(200).send(updated);
    },

    async deleteNote(request, reply) {
      const user = request.user!;
      const { noteId } = request.params;

      await service.deleteNote(database, noteId, discussionActor(user));
      await reply.status(200).send({ message: "Note deleted successfully." });
    },

    async importImage(request, reply) {
      const user = request.user!;
      reply.header("Cache-Control", "private, no-store");

      const picture = await service.importImage(
        database,
        discussionActor(user),
        request.body,
      );
      await reply.status(200).send(picture);
    },
  };
}
