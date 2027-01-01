import {
  linkOfferParamsSchema,
  recordVisitRequestSchema,
  recordVisitResponseSchema,
} from "@veolms/contracts";
import { withLocalCommit } from "@veolms/database";
import { z } from "zod";

import { sharedBatchWriter } from "../../lib/batch-writer.ts";
import { errorResponse } from "../../lib/errors.ts";
import { perAccount, perAddress } from "../../lib/rate-limits.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createCampaignTrackingController } from "./campaign-tracking.controller.ts";
import { insertVisits, type VisitRow } from "./campaign-tracking.repository.ts";
import { createCampaignTrackingService } from "./campaign-tracking.service.ts";

/** Where visitors come from (docs/campaign-tracking.md). */
const campaignTrackingRoutes: RoutePlugin = async (app, options) => {
  const { middleware, signedIn } = createPermissionPreHandlers(
    options.database,
  );
  // Visits arriving together are saved together.
  const visits = sharedBatchWriter<VisitRow>(app, options.database, {
    name: "site-visits",
    write: (rows) =>
      withLocalCommit(options.database, (trx) => insertVisits(trx, rows)),
    logger: app.log,
  });
  const controller = createCampaignTrackingController(
    createCampaignTrackingService({
      database: options.database,
      saveVisit: (visit) => visits.save(visit),
      logger: app.log,
    }),
  );

  app.post(
    "/visits",
    {
      // Many phones share one address.
      config: { rateLimit: perAddress(600, "1 minute") },
      preHandler: [
        middleware.authenticate,
        middleware.requireMfaVerifiedIfAuthenticated,
      ],
      schema: {
        operationId: "recordVisit",
        tags: ["Campaign tracking"],
        summary: "A page opened from outside the site",
        body: recordVisitRequestSchema,
        response: {
          200: jsonResponse(
            "What the link that led here gives.",
            recordVisitResponseSchema,
          ),
          403: errorResponse("MFA step-up required."),
          429: errorResponse("Too many requests."),
        },
      },
    },
    controller.recordVisit,
  );

  app.get(
    "/visits/offers/:linkId",
    {
      config: { rateLimit: perAddress(600, "1 minute") },
      preHandler: [
        middleware.authenticate,
        middleware.requireMfaVerifiedIfAuthenticated,
      ],
      schema: {
        operationId: "getLinkOffer",
        tags: ["Campaign tracking"],
        summary: "What a link opened before gives now",
        params: linkOfferParamsSchema,
        response: {
          200: jsonResponse(
            "The offer, or null when it gives nothing any more.",
            recordVisitResponseSchema,
          ),
          403: errorResponse("MFA step-up required."),
          429: errorResponse("Too many requests."),
        },
      },
    },
    controller.getLinkOffer,
  );

  app.post(
    "/visits/claim",
    {
      config: { rateLimit: perAccount(30, "1 minute") },
      preHandler: signedIn,
      schema: {
        operationId: "claimVisits",
        tags: ["Campaign tracking"],
        summary: "Tie this browser's visits to the signed-in account",
        response: {
          200: jsonResponse("Done.", z.object({ ok: z.literal(true) })),
          401: errorResponse("Unauthorized"),
        },
      },
    },
    controller.claimVisits,
  );
};

export default campaignTrackingRoutes;
