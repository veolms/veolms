import {
  getSettingsJsonSchema,
  getThemeJsonSchema,
  type CreateSettingsRequest,
  type UpdateSettingsRequest,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { SettingsService } from "./settings.service.ts";

export function createSettingsController({
  service,
}: {
  service: SettingsService;
}) {
  async function get(request: FastifyRequest) {
    return await service.get(request.user!.id);
  }

  async function create(
    request: FastifyRequest<{ Body: CreateSettingsRequest }>,
    reply: FastifyReply,
  ) {
    const settings = await service.create(
      request.user!.id,
      request.body.settings,
    );
    reply.code(201);
    return settings;
  }

  async function update(
    request: FastifyRequest<{ Body: UpdateSettingsRequest }>,
  ) {
    return await service.update(
      request.user!.id,
      request.body.revision,
      request.body.settings,
    );
  }

  async function settingsJsonSchema(
    _request: FastifyRequest,
    reply: FastifyReply,
  ) {
    // The schema is versioned and cannot change between deployments of v1.
    reply.header("cache-control", "public, max-age=86400, immutable");
    return getSettingsJsonSchema();
  }

  async function themeJsonSchema(
    _request: FastifyRequest,
    reply: FastifyReply,
  ) {
    reply.header("cache-control", "public, max-age=86400, immutable");
    return getThemeJsonSchema();
  }

  return { get, create, update, settingsJsonSchema, themeJsonSchema };
}

export type SettingsController = ReturnType<typeof createSettingsController>;
