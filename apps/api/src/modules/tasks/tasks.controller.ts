import type {
  TaskCommentRequest,
  TaskCreateRequest,
  TaskForwardRequest,
  TaskFromMessageRequest,
  TaskListQuery,
  TaskStatsQuery,
  TaskUpdateRequest,
} from "@veolms/contracts";
import { httpError } from "../../lib/errors.ts";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { TasksService } from "./tasks.service.ts";

function multipartNumber(field: unknown): number | null {
  if (!field || typeof field !== "object") return null;
  const value = Number((field as { value?: unknown }).value);
  return Number.isInteger(value) && value > 0 && value <= 20_000 ? value : null;
}

type TaskParams = { Params: { taskId: string } };
type CommentParams = { Params: { taskId: string; commentId: string } };

export function createTasksController({ service }: { service: TasksService }) {
  async function create(
    request: FastifyRequest<{ Body: TaskCreateRequest }>,
    reply: FastifyReply,
  ) {
    await reply
      .status(201)
      .send(await service.create(request.user!.id, request.body));
  }

  async function createFromMessage(
    request: FastifyRequest<{ Body: TaskFromMessageRequest }>,
    reply: FastifyReply,
  ) {
    const { detail, created } = await service.createFromMessage(
      request.user!.id,
      request.body,
    );
    await reply.status(created ? 201 : 200).send(detail);
  }

  async function remove(
    request: FastifyRequest<TaskParams>,
    reply: FastifyReply,
  ) {
    await service.remove(request.user!.id, request.params.taskId);
    await reply.status(204).send();
  }

  async function uploadAttachment(
    request: FastifyRequest,
    reply: FastifyReply,
  ) {
    const file = await request.file();
    if (!file) throw httpError(400, "FILE_REQUIRED", "No file provided");
    try {
      const attachment = await service.uploadAttachment(
        request.user!.id,
        {
          filename: file.filename,
          mimetype: file.mimetype,
          stream: file.file,
          isTruncated: () => file.file.truncated,
          dimensions: () => ({
            width: multipartNumber(file.fields.width),
            height: multipartNumber(file.fields.height),
          }),
        },
        request.user!.roles,
      );
      await reply.status(201).send(attachment);
    } catch (error) {
      // Refused before the stream was read: drain it so the request ends.
      file.file.resume();
      throw error;
    }
  }

  async function openAttachment(
    request: FastifyRequest<{ Params: { attachmentId: string } }>,
    reply: FastifyReply,
  ) {
    const file = await service.openAttachment(
      request.user!.id,
      request.params.attachmentId,
      request.headers.range,
    );
    reply.header("X-Content-Type-Options", "nosniff");
    if (file.kind === "redirect") {
      reply.header("Cache-Control", `private, max-age=${file.maxAge}`);
      return reply.redirect(file.url, 302);
    }
    if (file.range) {
      reply
        .status(206)
        .header(
          "Content-Range",
          `bytes ${file.range.start}-${file.range.end}/${file.size}`,
        );
    }
    return (
      reply
        .header("Accept-Ranges", "bytes")
        .header("Content-Type", file.mimeType)
        .header(
          "Content-Length",
          file.range ? file.range.end - file.range.start + 1 : file.size,
        )
        .header("Content-Disposition", file.disposition)
        // Access is checked on every request.
        .header("Cache-Control", "private, no-store")
        .send(file.stream)
    );
  }

  async function list(request: FastifyRequest<{ Querystring: TaskListQuery }>) {
    return await service.list(request.user!.id, request.query);
  }

  async function stats(
    request: FastifyRequest<{
      Querystring: TaskStatsQuery;
    }>,
  ) {
    return await service.stats(
      request.user!.id,
      request.query.scope,
      request.query.roomId,
      request.query.assignee,
    );
  }

  async function team(
    request: FastifyRequest<{ Querystring: { search?: string } }>,
  ) {
    return await service.team(request.user!.id, request.query.search);
  }

  async function get(request: FastifyRequest<TaskParams>) {
    return await service.detail(request.user!.id, request.params.taskId);
  }

  async function update(
    request: FastifyRequest<TaskParams & { Body: TaskUpdateRequest }>,
  ) {
    return await service.update(
      request.user!.id,
      request.params.taskId,
      request.body,
    );
  }

  async function forward(
    request: FastifyRequest<TaskParams & { Body: TaskForwardRequest }>,
  ) {
    return await service.forward(
      request.user!.id,
      request.params.taskId,
      request.body,
    );
  }

  async function addComment(
    request: FastifyRequest<TaskParams & { Body: TaskCommentRequest }>,
    reply: FastifyReply,
  ) {
    await reply
      .status(201)
      .send(
        await service.addComment(
          request.user!.id,
          request.params.taskId,
          request.body,
        ),
      );
  }

  async function editComment(
    request: FastifyRequest<CommentParams & { Body: { content: string } }>,
  ) {
    return await service.editComment(
      request.user!.id,
      request.params.taskId,
      request.params.commentId,
      request.body.content,
    );
  }

  async function deleteComment(request: FastifyRequest<CommentParams>) {
    return await service.deleteComment(
      request.user!.id,
      request.params.taskId,
      request.params.commentId,
    );
  }

  return {
    create,
    createFromMessage,
    uploadAttachment,
    openAttachment,
    list,
    stats,
    team,
    get,
    update,
    forward,
    remove,
    addComment,
    editComment,
    deleteComment,
  };
}
