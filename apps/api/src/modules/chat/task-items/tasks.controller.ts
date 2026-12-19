import type {
  ChatAllTasksQuery,
  ChatTaskCreateRequest,
  ChatTaskForwardRequest,
  ChatTaskOverviewQuery,
  ChatTaskPatchRequest,
  ChatTaskStatus,
  ChatTaskUpdateRequest,
} from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import type { TasksService } from "./tasks.service.ts";

type MessageParams = { Params: { roomId: string; seq: number } };

export function createTasksController({ service }: { service: TasksService }) {
  return {
    async make(
      request: FastifyRequest<MessageParams & { Body?: ChatTaskCreateRequest }>,
    ) {
      return service.make(
        request.user!.id,
        request.params.roomId,
        request.params.seq,
        request.body ?? {},
      );
    },

    async remove(request: FastifyRequest<MessageParams>) {
      return service.remove(
        request.user!.id,
        request.params.roomId,
        request.params.seq,
      );
    },

    async update(
      request: FastifyRequest<MessageParams & { Body: ChatTaskUpdateRequest }>,
    ) {
      return service.update(
        request.user!.id,
        request.params.roomId,
        request.params.seq,
        request.body,
      );
    },

    async list(
      request: FastifyRequest<{
        Params: { roomId: string };
        Querystring: {
          status: ChatTaskStatus;
          mine?: "1";
          cursor?: number;
        };
      }>,
    ) {
      return service.list(
        request.user!.id,
        request.params.roomId,
        request.query,
      );
    },

    async listAll(request: FastifyRequest<{ Querystring: ChatAllTasksQuery }>) {
      return service.listAll(request.user!.id, request.query);
    },

    async overview(
      request: FastifyRequest<{ Querystring: ChatTaskOverviewQuery }>,
    ) {
      return service.overview(request.user!.id, request.query);
    },

    async detail(request: FastifyRequest<{ Params: { taskId: string } }>) {
      return service.detail(request.user!.id, request.params.taskId);
    },

    async patch(
      request: FastifyRequest<{
        Params: { taskId: string };
        Body: ChatTaskPatchRequest;
      }>,
    ) {
      return service.patch(
        request.user!.id,
        request.params.taskId,
        request.body,
      );
    },

    async forward(
      request: FastifyRequest<{
        Params: { taskId: string };
        Body: ChatTaskForwardRequest;
      }>,
    ) {
      return service.forward(
        request.user!.id,
        request.params.taskId,
        request.body.assigneeId,
      );
    },
  };
}
