import type { FastifyRequest } from "fastify";
import type { UpdateCourseForensicWatermarkRequest } from "@veolms/contracts";
import type { ForensicWatermarkService } from "./forensic-watermark.service.ts";

export function createForensicWatermarkController({
  service,
}: {
  service: ForensicWatermarkService;
}) {
  async function getForensicWatermark(
    request: FastifyRequest<{ Params: { id: string } }>,
  ) {
    return await service.getForensicWatermark(request.params.id, request.user!);
  }

  async function setForensicWatermark(
    request: FastifyRequest<{
      Params: { id: string };
      Body: UpdateCourseForensicWatermarkRequest;
    }>,
  ) {
    return await service.setForensicWatermark(
      request.params.id,
      request.body.enabled,
      request.user!,
    );
  }

  return { getForensicWatermark, setForensicWatermark };
}
