import type {
  CreateTaAccountRequest,
  TaActivityQuery,
  UpdateTaAccountRequest,
} from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import type {
  TaAccountsService,
  TaRequestMeta,
} from "./ta-accounts.service.ts";

type AccountParams = { userId: string };
type MainParams = { mainUserId: string };

export function createTaAccountsController(service: TaAccountsService) {
  // Every route runs after authentication, so the user is present.
  const meta = (request: FastifyRequest): TaRequestMeta => ({
    actorUserId: request.user!.id,
    ip: request.ip,
    userAgent: request.headers["user-agent"] ?? null,
  });

  return {
    list: async () => ({ accounts: await service.list() }),

    getByMain: async (request: FastifyRequest<{ Params: MainParams }>) =>
      await service.getByMain(request.params.mainUserId),

    get: async (request: FastifyRequest<{ Params: AccountParams }>) => ({
      account: await service.get(request.params.userId),
    }),

    create: async (
      request: FastifyRequest<{ Body: CreateTaAccountRequest }>,
    ) => ({ account: await service.create(request.body, meta(request)) }),

    update: async (
      request: FastifyRequest<{
        Params: AccountParams;
        Body: UpdateTaAccountRequest;
      }>,
    ) => ({
      account: await service.update(
        request.params.userId,
        request.body,
        meta(request),
      ),
    }),

    remove: async (request: FastifyRequest<{ Params: AccountParams }>) => {
      await service.remove(request.params.userId, meta(request));
      return { message: "TA account removed." };
    },

    requestAdminSignIn: async (
      request: FastifyRequest<{ Params: AccountParams }>,
    ) => await service.requestAdminSignIn(request.params.userId, meta(request)),

    activity: async (
      request: FastifyRequest<{
        Params: AccountParams;
        Querystring: TaActivityQuery;
      }>,
    ) => await service.activity(request.params.userId, request.query),
  };
}
