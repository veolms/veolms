import type {
  VeoCorrectionApproveRequest,
  VeoOverviewDays,
  VeoOverviewResponse,
} from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import type { VeoCorrections } from "./veo-agent.corrections.ts";

type One = { Params: { correctionId: string } };
export type CorrectionReview = One & { Body: { version: number } };
export type CorrectionApproval = One & { Body: VeoCorrectionApproveRequest };
export type OverviewOf = { Querystring: { days: VeoOverviewDays } };

export function createVeoAdminController({
  corrections,
  overview,
}: {
  corrections: VeoCorrections;
  overview: (days: VeoOverviewDays) => Promise<VeoOverviewResponse>;
}) {
  const review =
    (action: "reject" | "withdraw") =>
    async (request: FastifyRequest<CorrectionReview>) =>
      await corrections[action](
        request.user!.id,
        request.params.correctionId,
        request.body.version,
      );

  return {
    overview: async (request: FastifyRequest<OverviewOf>) =>
      await overview(request.query.days),

    list: async () => await corrections.list(),

    async approve(request: FastifyRequest<CorrectionApproval>) {
      const { correctionId } = request.params;
      const { version, example } = request.body;
      const userId = request.user!.id;
      request.log.info({ userId, correctionId }, "veo correction approved");
      return await corrections.approve(userId, correctionId, version, example);
    },

    reject: review("reject"),
    withdraw: review("withdraw"),
  };
}

export type VeoAdminController = ReturnType<typeof createVeoAdminController>;
