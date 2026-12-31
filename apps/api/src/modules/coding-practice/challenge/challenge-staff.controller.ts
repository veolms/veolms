import type { ImportChallengeRequest } from "@veolms/contracts";
import type { FastifyRequest } from "fastify";
import type { ChallengeStaffService } from "./challenge-staff.service.ts";

const actor = (request: FastifyRequest) => {
  const { user } = request as FastifyRequest & {
    user: NonNullable<FastifyRequest["user"]>;
  };
  return { id: user.id, roles: user.roles };
};
const courseId = (request: FastifyRequest) =>
  (request.params as { courseId: string }).courseId;

export function createChallengeStaffController(staff: ChallengeStaffService) {
  return {
    get: async (request: FastifyRequest) =>
      staff.getChallenge(actor(request), courseId(request)),
    import: async (request: FastifyRequest) =>
      staff.importChallenge(
        actor(request),
        courseId(request),
        (request.body as ImportChallengeRequest).definition,
      ),
    publish: async (request: FastifyRequest) =>
      staff.publishChallenge(actor(request), courseId(request)),
    unpublish: async (request: FastifyRequest) =>
      staff.unpublishChallenge(actor(request), courseId(request)),
  };
}
