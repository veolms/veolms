import type { FastifyReply, FastifyRequest } from "fastify";
import type {
  CreateCourseIncludeOptionRequest,
  UpdateCourseIncludeOptionRequest,
} from "@veolms/contracts";
import type { IncludeOptionsService } from "./include-options.service.ts";

export function createIncludeOptionsController({
  service,
}: {
  service: IncludeOptionsService;
}) {
  async function listOptions(request: FastifyRequest) {
    return { items: await service.listOptions(request.user!.id) };
  }

  async function createOption(
    request: FastifyRequest<{ Body: CreateCourseIncludeOptionRequest }>,
    reply: FastifyReply,
  ) {
    const option = await service.createOption(request.user!.id, request.body);
    reply.code(201);
    return option;
  }

  async function updateOption(
    request: FastifyRequest<{
      Params: { optionId: string };
      Body: UpdateCourseIncludeOptionRequest;
    }>,
  ) {
    return await service.updateOption(
      request.user!.id,
      request.params.optionId,
      request.body,
    );
  }

  async function deleteOption(
    request: FastifyRequest<{ Params: { optionId: string } }>,
  ) {
    return await service.deleteOption(
      request.user!.id,
      request.params.optionId,
    );
  }

  return { listOptions, createOption, updateOption, deleteOption };
}
