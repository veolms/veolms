import type {
  CreateShortLinkRequest,
  ShortLinkPathCheckQuery,
  UpdateShortLinkRequest,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import { httpError } from "../../lib/errors.ts";
import type { LinksService } from "./links.service.ts";
import { isPreviewAgent, visitLocation } from "./links.rules.ts";
import { isVisitReportTrusted, VISIT_KEY_HEADER } from "./links.visit-key.ts";

export function createLinksController({
  service,
  visitKey,
}: {
  service: LinksService;
  /** SHORT_LINKS_VISIT_KEY; without one every visit report is counted. */
  visitKey?: string | undefined;
}) {
  return {
    async list(request: FastifyRequest) {
      return { links: await service.list(request.user?.id ?? null) };
    },

    async check(
      request: FastifyRequest<{ Querystring: ShortLinkPathCheckQuery }>,
    ) {
      return await service.check(request.query.path, request.query.linkId);
    },

    async create(request: FastifyRequest<{ Body: CreateShortLinkRequest }>) {
      return await service.create(request.body, request.user?.id ?? null);
    },

    async update(
      request: FastifyRequest<{
        Params: { linkId: string };
        Body: UpdateShortLinkRequest;
      }>,
    ) {
      return await service.update(
        request.params.linkId,
        request.body,
        request.user?.id ?? null,
      );
    },

    async remove(request: FastifyRequest<{ Params: { linkId: string } }>) {
      await service.remove(request.params.linkId);
      return { deleted: true as const };
    },

    /**
     * The website Worker's lookup. Cached at the edge (the answer is the
     * same for everyone), "no link" included, so an unknown path does not
     * reach the API again until the cache is purged or expires.
     */
    async resolve(
      request: FastifyRequest<{ Querystring: { path: string } }>,
      reply: FastifyReply,
    ) {
      const link = await service.resolve(request.query.path);
      // Never cache a miss (null) for 24h: a newly created link must not stay
      // stuck on a stale 404 if an edge purge fails or lags (Task #70).
      const edgeSeconds = link ? service.edgeCacheSeconds : 30;
      reply.header(
        "Cache-Control",
        `public, max-age=0, s-maxage=${edgeSeconds}`,
      );
      return { link };
    },

    /**
     * Opens a link for a site with no Worker (Docker: deploy/Caddyfile).
     * 404 lets the web server show the app instead.
     */
    async open(
      request: FastifyRequest<{ Params: { "*": string } }>,
      reply: FastifyReply,
    ) {
      // With a key only the Worker counts visits, and it opens links itself.
      const link = visitKey
        ? null
        : await service.resolve(`/${request.params["*"]}`);
      if (!link) throw httpError(404, "LINK_NOT_FOUND", "No link here.");
      if (
        request.method === "GET" &&
        !isPreviewAgent(request.headers["user-agent"])
      ) {
        // A visit that cannot be counted must still reach its page.
        await service.recordVisit(link.id).catch((err: unknown) => {
          request.log.warn({ err, linkId: link.id }, "Visit not counted");
        });
      }
      const queryAt = request.url.indexOf("?");
      // shortcut: a rewrite link redirects, until something here proxies pages.
      return reply
        .header("Cache-Control", "no-store")
        .redirect(
          visitLocation(link, queryAt < 0 ? "" : request.url.slice(queryAt)),
          link.redirectStatus,
        );
    },

    /**
     * A visit the website Worker has answered. The address is public, so
     * the Worker proves itself with the key it shares with the API.
     */
    async visit(request: FastifyRequest<{ Body: { id: string } }>) {
      if (!isVisitReportTrusted(request.headers[VISIT_KEY_HEADER], visitKey)) {
        throw httpError(
          403,
          "LINK_VISIT_NOT_ALLOWED",
          "Visits are reported by the website only.",
        );
      }
      await service.recordVisit(request.body.id);
      return { counted: true as const };
    },
  };
}
