import type {
  AiConnectionParams,
  AiConsentPreviewRequest,
  AiConsentRequest,
  CreateAiKeyRequest,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
  connectionNotFound,
  type AiConnectionService,
} from "./ai-connections.service.ts";
import type { ConnectService } from "./connect.service.ts";

type ById = FastifyRequest<{ Params: AiConnectionParams }>;

export function createAiConnectionsController({
  connections,
  connect,
}: {
  connections: AiConnectionService;
  connect: ConnectService;
}) {
  return {
    list: async (request: FastifyRequest) => ({
      connections: await connections.listMine(request.user!.id),
    }),
    calls: async (request: ById) => ({
      calls: await connections.recentCalls(request.user!.id, request.params.id),
    }),
    makeKey: async (
      request: FastifyRequest<{ Body: CreateAiKeyRequest }>,
      reply: FastifyReply,
    ) => {
      const made = await connect.makeKey(
        { userId: request.user!.id, sessionId: request.session!.id },
        request.body,
      );
      return reply.code(201).header("Cache-Control", "no-store").send(made);
    },
    previewConsent: async (
      request: FastifyRequest<{ Body: AiConsentPreviewRequest }>,
    ) => await connect.previewConsent(request.user!.id, request.body),
    answerConsent: async (
      request: FastifyRequest<{ Body: AiConsentRequest }>,
      reply: FastifyReply,
    ) => {
      reply.header("Cache-Control", "no-store");
      return await connect.answerConsent(
        { userId: request.user!.id, sessionId: request.session!.id },
        request.body,
      );
    },
    revoke: async (request: ById) => {
      if (!(await connections.revoke(request.user!.id, request.params.id)))
        throw connectionNotFound();
      return { revoked: true as const };
    },
    listAll: async () => ({ connections: await connections.listAll() }),
    revokeAny: async (request: ById) => {
      if (!(await connections.revokeAny(request.params.id)))
        throw connectionNotFound();
      return { revoked: true as const };
    },
  };
}
