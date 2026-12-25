import type { PatternPickRequest } from "@veolms/contracts";
import type { FastifyRequest } from "fastify";
import type { ChallengeGates } from "./challenge-gates.service.ts";
import type { QuickCheck } from "./challenge-quick-check.service.ts";
import type { ChallengeRead } from "./challenge-read.service.ts";

const actor = (request: FastifyRequest) => {
  const { user } = request as FastifyRequest & {
    user: NonNullable<FastifyRequest["user"]>;
  };
  return { id: user.id, roles: user.roles };
};
const params = <T>(request: FastifyRequest) => request.params as T;
const slug = (request: FastifyRequest) =>
  params<{ slug: string }>(request).slug;
const assignmentId = (request: FastifyRequest) =>
  params<{ assignmentId: string }>(request).assignmentId;

export function createChallengeController({
  gates,
  read,
  quickCheck,
}: {
  gates: ChallengeGates;
  read: ChallengeRead;
  quickCheck: QuickCheck;
}) {
  return {
    overview: async (request: FastifyRequest) => read.overview(slug(request)),
    mine: async (request: FastifyRequest) => read.myChallenges(actor(request)),
    me: async (request: FastifyRequest) =>
      read.me(actor(request), slug(request)),
    basics: async (request: FastifyRequest) =>
      read.basics(actor(request), slug(request)),
    quickCheck: async (request: FastifyRequest) =>
      quickCheck.read(actor(request), slug(request)),
    startQuickCheck: async (request: FastifyRequest) =>
      quickCheck.start(actor(request), slug(request)),
    finishQuickCheck: async (request: FastifyRequest) =>
      quickCheck.finish(actor(request), slug(request)),
    patterns: async (request: FastifyRequest) =>
      read.patterns(actor(request), slug(request)),
    ofCourse: async (request: FastifyRequest) =>
      read.courseChallenge(
        actor(request),
        params<{ courseId: string }>(request).courseId,
      ),
    ofAssignment: async (request: FastifyRequest) =>
      read.assignmentChallenge(actor(request), assignmentId(request)),
    start: async (request: FastifyRequest) =>
      gates.start(actor(request), slug(request)),
    startPhase: async (request: FastifyRequest) =>
      gates.startPhase(
        actor(request),
        slug(request),
        params<{ phaseKey: string }>(request).phaseKey,
      ),
    startMock: async (request: FastifyRequest) =>
      gates.startMock(
        actor(request),
        slug(request),
        params<{ day: number }>(request).day,
      ),
    pick: async (request: FastifyRequest) =>
      gates.lockPick(
        actor(request),
        assignmentId(request),
        request.body as PatternPickRequest,
      ),
  };
}
