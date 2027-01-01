import type { FastifyReply, FastifyRequest } from "fastify";
import type {
  ImportNotionImageRequest,
  RestoreNotesRequest,
} from "@veolms/contracts";
import { z } from "zod";

import { AppError } from "../../../lib/errors.ts";

import type { LessonNotesService } from "./lesson-notes.service.ts";

type LessonParams = { id: string; lessonId: string };

/** At most this many ids of one kind are asked about at once. */
const MAX_LINK_IDS = 10;
const linkIdsSchema = z.array(z.uuid()).max(MAX_LINK_IDS);

/** A comma-separated query value as ids; 400 when one is not an id or there are too many. */
function parseIds(raw: string | undefined): string[] {
  const parsed = linkIdsSchema.safeParse(
    raw ? raw.split(",").filter((part) => part !== "") : [],
  );
  if (!parsed.success) {
    throw new AppError(
      400,
      "INVALID_LINK_IDS",
      `Ask about at most ${MAX_LINK_IDS} ids, each an id.`,
    );
  }
  return parsed.data;
}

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
      Body: { doc?: unknown; expectedUpdatedAt?: string | null };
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

  async function restoreNotes(
    request: FastifyRequest<{
      Params: LessonParams;
      Body: RestoreNotesRequest;
    }>,
    reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "private, no-store");
    return await service.restoreNotes(
      request.params.id,
      request.params.lessonId,
      request.body.deletedAt,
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

  async function linkOptions(
    request: FastifyRequest<{ Params: LessonParams }>,
    reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "private, no-store");
    return await service.linkOptions(
      request.params.id,
      request.params.lessonId,
      request.user!.id,
      request.user?.roles,
    );
  }

  async function links(
    request: FastifyRequest<{
      Params: LessonParams;
      Querystring: { quizIds?: string; assignmentIds?: string };
    }>,
    reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "private, no-store");
    return await service.links(
      request.params.id,
      request.params.lessonId,
      {
        quizIds: parseIds(request.query.quizIds),
        assignmentIds: parseIds(request.query.assignmentIds),
      },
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

  return {
    getDraft,
    saveDraft,
    deleteNotes,
    restoreNotes,
    publish,
    linkOptions,
    links,
    importImage,
  };
}
