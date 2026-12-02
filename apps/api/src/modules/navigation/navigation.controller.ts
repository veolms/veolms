import type { FastifyReply, FastifyRequest } from "fastify";
import type { AuthMiddleware } from "../../middlewares/auth.middleware.ts";
import type { NavigationService } from "./navigation.service.ts";

export interface NavigationControllerOptions {
  service: NavigationService;
  middleware: Pick<AuthMiddleware, "sessionHasPendingMfa">;
}

export function createNavigationController({
  service,
  middleware,
}: NavigationControllerOptions) {
  async function getSidenav(request: FastifyRequest, _reply: FastifyReply) {
    // Before its second step a session is told what a visitor is: a staff
    // account's menus, roles and permissions come after it.
    const userId = middleware.sessionHasPendingMfa(request)
      ? null
      : (request.user?.id ?? null);
    return service.getSidenav(userId);
  }

  return {
    getSidenav,
  };
}

export type NavigationController = ReturnType<
  typeof createNavigationController
>;
