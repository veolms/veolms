import {
  siteNoticesQuerySchema,
  siteNoticesResponseSchema,
  type SiteNoticesQuery,
  type SiteNoticesResponse,
} from "@veolms/contracts";
import { siteNotices } from "@veolms/config";
import type { FastifyReply, FastifyRequest } from "fastify";

import { errorResponse, httpError } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createAuthMiddleware } from "../../middlewares/auth.middleware.ts";
import { createSessionService } from "../auth/session/session.service.ts";

/**
 * The banners the site shows now (see `setSiteNoticesProvider`): `public`
 * for every page, to everyone; `admin` for the admin area, to signed-in
 * people. With no provider the list is empty. Answers are not cached by
 * the browser for long, so a notice appears and ends on time.
 */
const siteNoticesRoutes: RoutePlugin = async (app, options) => {
  const middleware = createAuthMiddleware(
    createSessionService({ database: options.database }),
  );

  app.get(
    "/site-notices",
    {
      preHandler: [middleware.authenticate],
      schema: {
        operationId: "listSiteNotices",
        tags: ["Site notices"],
        summary: "The banners to show now",
        description:
          "Public for `surface=public`; `surface=admin` needs a signed-in account.",
        querystring: siteNoticesQuerySchema,
        response: {
          200: jsonResponse(
            "The notices, newest first.",
            siteNoticesResponseSchema,
          ),
          401: errorResponse("Sign in to see admin notices."),
        },
      },
    },
    async (
      request: FastifyRequest<{ Querystring: SiteNoticesQuery }>,
      reply: FastifyReply,
    ): Promise<SiteNoticesResponse | void> => {
      if (request.query.surface === "admin" && !request.user) {
        return reply
          .code(401)
          .send(
            httpError(401, "UNAUTHORIZED", "Authentication required").toJSON(),
          );
      }
      void reply.header("cache-control", "private, max-age=30");
      const notices = await siteNotices(request.query.surface);
      return {
        items: notices.map((notice) => ({
          id: notice.id,
          severity: notice.severity,
          title: notice.title,
          body: notice.body,
          dismissible: notice.dismissible,
          endsAt: notice.endsAt?.toISOString() ?? null,
        })),
      };
    },
  );
};

export default siteNoticesRoutes;
