import type {
  StudentDeactivateRequest,
  StudentDeleteRequest,
  StudentUsernameParams,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import type {
  AccountClosingService,
  ClosingActor,
} from "./account-closing.service.ts";
import type { AccountDeletionService } from "./account-deletion.service.ts";

type StudentRequest = { Params: StudentUsernameParams };

// Every route runs behind a permission check, so the user is always present.
const actorOf = (request: FastifyRequest): ClosingActor => ({
  id: request.user!.id,
  ip: request.ip,
  userAgent: request.headers["user-agent"] ?? null,
});

export function createAccountClosingController(
  service: AccountClosingService,
  deletion: AccountDeletionService,
) {
  return {
    async deactivate(
      request: FastifyRequest<
        StudentRequest & { Body: StudentDeactivateRequest }
      >,
      reply: FastifyReply,
    ) {
      await service.deactivate(
        request.params.username,
        request.body.reason,
        actorOf(request),
      );
      return reply.code(204).send();
    },

    async restore(
      request: FastifyRequest<StudentRequest>,
      reply: FastifyReply,
    ) {
      await service.restore(request.params.username, actorOf(request));
      return reply.code(204).send();
    },

    async deletionPreview(
      request: FastifyRequest<StudentRequest>,
      reply: FastifyReply,
    ) {
      return reply.send(await deletion.preview(request.params.username));
    },

    async remove(
      request: FastifyRequest<StudentRequest & { Body: StudentDeleteRequest }>,
      reply: FastifyReply,
    ) {
      await deletion.remove(
        request.params.username,
        request.body,
        actorOf(request),
      );
      return reply.code(204).send();
    },
  };
}
