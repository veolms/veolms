import type {
  ChatScheduleMessageRequest,
  ChatUpdateScheduledRequest,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { ScheduledService } from "./scheduled.service.ts";

type Params = { Params: { id: string } };

export function createScheduledController({
  service,
}: {
  service: ScheduledService;
}) {
  return {
    async list(request: FastifyRequest) {
      return service.list(request.user!.id);
    },

    async create(
      request: FastifyRequest<{ Body: ChatScheduleMessageRequest }>,
      reply: FastifyReply,
    ) {
      const answer = await service.create(request.user!.id, request.body);
      reply.code(201);
      return answer;
    },

    async update(
      request: FastifyRequest<Params & { Body: ChatUpdateScheduledRequest }>,
    ) {
      return service.update(request.user!.id, request.params.id, request.body);
    },

    async remove(request: FastifyRequest<Params>) {
      return service.remove(request.user!.id, request.params.id);
    },

    async restore(request: FastifyRequest<Params>) {
      return service.restore(request.user!.id, request.params.id);
    },

    async sendNow(request: FastifyRequest<Params>) {
      return service.sendNow(request.user!.id, request.params.id);
    },
  };
}
