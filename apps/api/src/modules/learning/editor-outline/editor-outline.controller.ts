import type { EditorCourseParams } from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import type { EditorOutlineService } from "./editor-outline.service.ts";

export function createEditorOutlineController({
  service,
}: {
  service: EditorOutlineService;
}) {
  async function listCourses(request: FastifyRequest) {
    return await service.listCourses(request.user!.id);
  }

  async function getOutline(
    request: FastifyRequest<{ Params: EditorCourseParams }>,
  ) {
    return await service.getOutline(
      { id: request.user!.id, roles: request.user!.roles },
      request.params.courseId,
    );
  }

  return { listCourses, getOutline };
}
