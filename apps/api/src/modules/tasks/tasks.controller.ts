import type {
  TaskCommentRequest,
  TaskCreateRequest,
  TaskForwardRequest,
  TaskListQuery,
  TaskUpdateRequest,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { TasksService } from "./tasks.service.ts";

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

  async function list(request: FastifyRequest<{ Querystring: TaskListQuery }>) {
    return await service.list(request.user!.id, request.query);
  }

  async function stats(
    request: FastifyRequest<{
      Querystring: { scope: TaskListQuery["scope"]; roomId?: string };
    }>,
  ) {
    return await service.stats(
      request.user!.id,
      request.query.scope,
      request.query.roomId,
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
    list,
    stats,
    team,
    get,
    update,
    forward,
    addComment,
    editComment,
    deleteComment,
  };
}
