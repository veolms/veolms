import type { FastifyReply, FastifyRequest } from "fastify";
import type { ImportNotionImageRequest } from "@veolms/contracts";

import type { LessonNotesService } from "./lesson-notes.service.ts";

type LessonParams = { id: string; lessonId: string };

/** The owner's notes routes: draft, publish, delete, Notion pictures. */
export function createLessonNotesController({
  service,
}: {
  service: LessonNotesService;
}) {
  async function getDraft(
    request: FastifyRequest<{ Params: LessonParams }>,
    reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "private, no-store");
    return await service.getDraft(
      request.params.id,
      request.params.lessonId,
      request.user!.id,
      request.user?.roles,
    );
  }

  async function saveDraft(
    request: FastifyRequest<{
      Params: LessonParams;
      Body: { doc?: unknown; expectedUpdatedAt?: string };
    }>,
    reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "private, no-store");
    return await service.saveDraft(
      request.params.id,
      request.params.lessonId,
      {
        doc: request.body.doc,
        ...(request.body.expectedUpdatedAt !== undefined
          ? { expectedUpdatedAt: request.body.expectedUpdatedAt }
          : {}),
      },
      request.user!.id,
      request.user?.roles,
    );
  }

  async function deleteNotes(
    request: FastifyRequest<{ Params: LessonParams }>,
    reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "private, no-store");
    return await service.deleteNotes(
      request.params.id,
      request.params.lessonId,
      request.user!.id,
      request.user?.roles,
    );
  }

  async function publish(
    request: FastifyRequest<{ Params: LessonParams }>,
    reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "private, no-store");
    return await service.publish(
      request.params.id,
      request.params.lessonId,
      request.user!.id,
      request.user?.roles,
    );
  }

  async function importImage(
    request: FastifyRequest<{
      Params: LessonParams;
      Body: ImportNotionImageRequest;
    }>,
    reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "private, no-store");
    return await service.importImage(
      request.params.id,
      request.params.lessonId,
      request.body,
      request.user!.id,
      request.user?.roles,
    );
  }

  return { getDraft, saveDraft, deleteNotes, publish, importImage };
}
