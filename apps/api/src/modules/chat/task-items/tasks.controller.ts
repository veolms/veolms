import type { ChatTaskStatus, ChatTaskUpdateRequest } from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import type { TasksService } from "./tasks.service.ts";

type MessageParams = { Params: { roomId: string; seq: number } };

export function createTasksController({ service }: { service: TasksService }) {
  return {
    async make(request: FastifyRequest<MessageParams>) {
      return service.make(
        request.user!.id,
        request.params.roomId,
        request.params.seq,
      );
    },

    async remove(request: FastifyRequest<MessageParams>) {
      return service.remove(
        request.user!.id,
        request.params.roomId,
        request.params.seq,
      );
    },

    async setDone(
      request: FastifyRequest<MessageParams & { Body: ChatTaskUpdateRequest }>,
    ) {
      return service.setDone(
        request.user!.id,
        request.params.roomId,
        request.params.seq,
        request.body.done,
      );
    },

    async list(
      request: FastifyRequest<{
        Params: { roomId: string };
        Querystring: { status: ChatTaskStatus; cursor?: number };
      }>,
    ) {
      return service.list(
        request.user!.id,
        request.params.roomId,
        request.query,
      );
    },
  };
}
