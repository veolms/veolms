import {
  SETTINGS_ACCOUNT_HEADER,
  getSettingsJsonSchema,
  getThemeJsonSchema,
  type CreateSettingsRequest,
  type RenameSettingsRevisionRequest,
  type SettingsRevisionParams,
  type UpdateSettingsRequest,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import { AppError } from "../../lib/errors.ts";
import type { SettingsService } from "./settings.service.ts";

function assertInitiatingAccount(request: FastifyRequest): void {
  const header = request.headers[SETTINGS_ACCOUNT_HEADER];
  const expected = Array.isArray(header) ? header[0] : header;
  if (
    typeof expected === "string" &&
    expected.length > 0 &&
    expected !== request.user!.id
  ) {
    throw new AppError(
      409,
      "SETTINGS_ACCOUNT_MISMATCH",
      "The signed-in account changed before settings.json could be read or saved. Reload and try again.",
    );
  }
}

export function createSettingsController({
  service,
}: {
  service: SettingsService;
}) {
  async function get(request: FastifyRequest) {
    assertInitiatingAccount(request);
    return await service.get(request.user!.id);
  }

  async function create(
    request: FastifyRequest<{ Body: CreateSettingsRequest }>,
    reply: FastifyReply,
  ) {
    assertInitiatingAccount(request);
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
    assertInitiatingAccount(request);
    return await service.update(
      request.user!.id,
      request.body.revision,
      request.body.settings,
    );
  }

  async function apply(
    request: FastifyRequest<{ Body: UpdateSettingsRequest }>,
  ) {
    assertInitiatingAccount(request);
    return await service.apply(
      request.user!.id,
      request.body.revision,
      request.body.settings,
    );
  }

  async function listRevisions(request: FastifyRequest) {
    assertInitiatingAccount(request);
    return await service.listSettingsRevisions(request.user!.id);
  }

  async function getRevision(
    request: FastifyRequest<{ Params: SettingsRevisionParams }>,
  ) {
    assertInitiatingAccount(request);
    return await service.getSettingsRevision(
      request.user!.id,
      request.params.id,
    );
  }

  async function renameRevision(
    request: FastifyRequest<{
      Params: SettingsRevisionParams;
      Body: RenameSettingsRevisionRequest;
    }>,
  ) {
    assertInitiatingAccount(request);
    return await service.renameSettingsRevision(
      request.user!.id,
      request.params.id,
      request.body.name,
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

  return {
    get,
    create,
    update,
    apply,
    listRevisions,
    getRevision,
    renameRevision,
    settingsJsonSchema,
    themeJsonSchema,
  };
}

export type SettingsController = ReturnType<typeof createSettingsController>;
