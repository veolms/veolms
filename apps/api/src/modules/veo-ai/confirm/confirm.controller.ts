import type { AiActionParams, ConfirmAiActionRequest } from "@veolms/contracts";
import type { FastifyRequest } from "fastify";
import type { Clicker, ConfirmService } from "./confirm.service.ts";

type ById = FastifyRequest<{ Params: AiActionParams }>;

const clickerOf = (request: FastifyRequest): Clicker => ({
  id: request.user!.id,
  sessionId: request.session!.id,
  roles: request.user!.roles,
  ip: request.ip,
});

export const createConfirmController = (service: ConfirmService) => ({
  list: (request: FastifyRequest) => service.list(clickerOf(request)),
  detail: (request: ById) =>
    service.detail(clickerOf(request), request.params.id),
  confirm: (
    request: FastifyRequest<{
      Params: AiActionParams;
      Body: ConfirmAiActionRequest;
    }>,
  ) =>
    service.confirm(clickerOf(request), request.params.id, request.body.proof),
  cancel: (request: ById) =>
    service.cancel(clickerOf(request), request.params.id),
  undo: (request: ById) => service.undo(clickerOf(request), request.params.id),
});
