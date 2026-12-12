import type { FastifyReply, FastifyRequest } from "fastify";
import type {
  CreateTranscodingProfileRequest,
  TranscodingPreviewRequest,
  UpdateMediaProcessingSettingsRequest,
  UpdateTranscodingProfileRequest,
} from "@veolms/contracts";
import { ADMIN_ROLE } from "../../auth/index.ts";
import type { MediaProcessingService } from "./media-processing.service.ts";

export function createMediaProcessingController({
  service,
}: {
  service: MediaProcessingService;
}) {
  async function getSettings() {
    return await service.getSettings();
  }

  async function updateSettings(
    request: FastifyRequest<{ Body: UpdateMediaProcessingSettingsRequest }>,
  ) {
    return await service.updateSettings(request.body, request.user?.id ?? null);
  }

  async function listProfiles() {
    return await service.listProfiles();
  }

  async function createProfile(
    request: FastifyRequest<{ Body: CreateTranscodingProfileRequest }>,
    reply: FastifyReply,
  ) {
    const profile = await service.createProfile(
      request.body,
      request.user?.id ?? null,
    );
    reply.code(201);
    return profile;
  }

  async function updateProfile(
    request: FastifyRequest<{
      Params: { id: string };
      Body: UpdateTranscodingProfileRequest;
    }>,
  ) {
    return await service.updateProfile(request.params.id, request.body, {
      isAdmin: Boolean(
        request.user?.roles.some((role) => role.toLowerCase() === ADMIN_ROLE),
      ),
    });
  }

  async function deleteProfile(
    request: FastifyRequest<{ Params: { id: string } }>,
  ) {
    await service.deleteProfile(request.params.id);
    return { deleted: true as const };
  }

  async function previewProfile(
    request: FastifyRequest<{ Body: TranscodingPreviewRequest }>,
  ) {
    return await service.previewProfile(request.body);
  }

  async function listWorkers() {
    return await service.listWorkers();
  }

  return {
    getSettings,
    updateSettings,
    listProfiles,
    createProfile,
    updateProfile,
    deleteProfile,
    previewProfile,
    listWorkers,
  };
}
