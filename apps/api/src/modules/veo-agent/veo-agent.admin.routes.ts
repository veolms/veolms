import {
  veoCorrectionApproveRequestSchema,
  veoCorrectionParamsSchema,
  veoCorrectionReviewRequestSchema,
  veoCorrectionsResponseSchema,
  veoOverviewQuerySchema,
  veoOverviewResponseSchema,
} from "@veolms/contracts";
import type {
  FastifyInstance,
  preHandlerAsyncHookHandler,
  RouteShorthandOptions,
} from "fastify";

import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type {
  CorrectionApproval,
  CorrectionReview,
  OverviewOf,
  VeoAdminController,
} from "./veo-agent.admin.controller.ts";

type RateLimit = NonNullable<RouteShorthandOptions["config"]>;

/** For admins: how the agent does, and what it may learn from the team. */
export function registerVeoAdminRoutes(
  app: FastifyInstance,
  {
    controller,
    preHandler,
    limit,
  }: {
    controller: VeoAdminController;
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

  app.get<OverviewOf>(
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
    controller.overview,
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
    controller.list,
  );

  app.post<CorrectionApproval>(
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
    controller.approve,
  );

  const review = (
    action: "reject" | "withdraw",
    operationId: string,
    summary: string,
  ) =>
    app.post<CorrectionReview>(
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
      controller[action],
    );
  review("reject", "rejectVeoCorrection", "Don't use it as an example");
  review("withdraw", "withdrawVeoCorrection", "Stop using it as an example");
}
