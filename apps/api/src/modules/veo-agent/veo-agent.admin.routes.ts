import {
  veoCorrectionApproveRequestSchema,
  veoCorrectionParamsSchema,
  veoCorrectionReviewRequestSchema,
  veoCorrectionsResponseSchema,
  veoOverviewQuerySchema,
  veoOverviewResponseSchema,
  type VeoCorrectionApproveRequest,
  type VeoOverviewDays,
  type VeoOverviewResponse,
} from "@veolms/contracts";
import type {
  FastifyInstance,
  FastifyRequest,
  preHandlerAsyncHookHandler,
  RouteShorthandOptions,
} from "fastify";

import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { VeoCorrections } from "./veo-agent.corrections.ts";

type One = { Params: { correctionId: string } };
type Review = One & { Body: { version: number } };
type RateLimit = NonNullable<RouteShorthandOptions["config"]>;

/** For admins: how the agent does, and what it may learn from the team. */
export function registerVeoAdminRoutes(
  app: FastifyInstance,
  {
    corrections,
    overview,
    preHandler,
    limit,
  }: {
    corrections: VeoCorrections;
    overview: (days: VeoOverviewDays) => Promise<VeoOverviewResponse>;
    preHandler: preHandlerAsyncHookHandler[];
    limit: RateLimit;
  },
) {
  const tags = ["Veo Agent"];
  const errors = {
    400: errorResponse("Invalid request"),
    401: errorResponse("Authentication required"),
    403: errorResponse("Not allowed"),
    404: errorResponse("Not found or not available"),
  };
  const PATH = "/veo-agent/corrections";
  const schema = (operationId: string, summary: string) => ({
    operationId,
    tags,
    summary,
    response: {
      200: jsonResponse(
        "Waiting and approved corrections",
        veoCorrectionsResponseSchema,
      ),
      ...errors,
      409: errorResponse("Someone changed it meanwhile"),
    },
  });

  app.get(
    "/veo-agent/overview",
    {
      preHandler,
      schema: {
        operationId: "getVeoAgentOverview",
        tags,
        summary: "The agent's totals of the last days",
        querystring: veoOverviewQuerySchema,
        response: {
          200: jsonResponse("Totals", veoOverviewResponseSchema),
          ...errors,
        },
      },
    },
    async (
      request: FastifyRequest<{ Querystring: { days: VeoOverviewDays } }>,
    ) => await overview(request.query.days),
  );

  app.get(
    PATH,
    {
      preHandler,
      schema: schema(
        "listVeoCorrections",
        "What the team changed on the agent's tickets",
      ),
    },
    async () => await corrections.list(),
  );

  app.post(
    `${PATH}/:correctionId/approve`,
    {
      config: limit,
      preHandler,
      schema: {
        ...schema("approveVeoCorrection", "Let the agent use it as an example"),
        params: veoCorrectionParamsSchema,
        body: veoCorrectionApproveRequestSchema,
      },
    },
    async (
      request: FastifyRequest<One & { Body: VeoCorrectionApproveRequest }>,
    ) => {
      const { correctionId } = request.params;
      const { version, example } = request.body;
      const userId = request.user!.id;
      request.log.info({ userId, correctionId }, "veo correction approved");
      return await corrections.approve(userId, correctionId, version, example);
    },
  );

  const review = (
    action: "reject" | "withdraw",
    operationId: string,
    summary: string,
  ) =>
    app.post(
      `${PATH}/:correctionId/${action}`,
      {
        config: limit,
        preHandler,
        schema: {
          ...schema(operationId, summary),
          params: veoCorrectionParamsSchema,
          body: veoCorrectionReviewRequestSchema,
        },
      },
      async (request: FastifyRequest<Review>) =>
        await corrections[action](
          request.user!.id,
          request.params.correctionId,
          request.body.version,
        ),
    );
  review("reject", "rejectVeoCorrection", "Don't use it as an example");
  review("withdraw", "withdrawVeoCorrection", "Stop using it as an example");
}
