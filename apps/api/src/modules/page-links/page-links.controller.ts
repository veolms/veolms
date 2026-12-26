import type { CreatePageLinkRequest } from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import type { PageLinksService } from "./page-links.service.ts";

export function createPageLinksController({
  service,
}: {
  service: PageLinksService;
}) {
  return {
    async create(request: FastifyRequest<{ Body: CreatePageLinkRequest }>) {
      return await service.create(request.user!.id, request.body.path);
    },

    async open(request: FastifyRequest<{ Params: { code: string } }>) {
      return await service.open(request.user!.id, request.params.code);
    },
  };
}
