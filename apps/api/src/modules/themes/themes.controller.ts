import {
  getThemeJsonSchema,
  type CreateThemeRequest,
  type ThemeIdParams,
  type UpdateThemeRequest,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { ThemesService } from "./themes.service.ts";

export function createThemesController({
  service,
}: {
  service: ThemesService;
}) {
  async function list(request: FastifyRequest) {
    return await service.list(request.user!.id);
  }

  async function create(
    request: FastifyRequest<{ Body: CreateThemeRequest }>,
    reply: FastifyReply,
  ) {
    const theme = await service.create(request.user!.id, request.body.document);
    reply.code(201);
    return theme;
  }

  async function get(request: FastifyRequest<{ Params: ThemeIdParams }>) {
    return await service.get(request.user!.id, request.params.themeId);
  }

  async function update(
    request: FastifyRequest<{
      Params: ThemeIdParams;
      Body: UpdateThemeRequest;
    }>,
  ) {
    return await service.update(
      request.user!.id,
      request.params.themeId,
      request.body.revision,
      request.body.document,
    );
  }

  async function remove(request: FastifyRequest<{ Params: ThemeIdParams }>) {
    return await service.remove(request.user!.id, request.params.themeId);
  }

  async function jsonSchema(_request: FastifyRequest, reply: FastifyReply) {
    // The schema is versioned and cannot change between deployments of v1.
    reply.header("cache-control", "public, max-age=86400, immutable");
    return getThemeJsonSchema();
  }

  return { list, create, get, update, remove, jsonSchema };
}

export type ThemesController = ReturnType<typeof createThemesController>;
