import {
  createPageLinkRequestSchema,
  pageLinkSchema,
  pageLinkTargetSchema,
} from "@veolms/contracts";
import { z } from "zod";

import { errorResponse } from "../../lib/errors.ts";
import { perAccount } from "../../lib/rate-limits.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createPageLinksController } from "./page-links.controller.ts";
import { createPageLinksService } from "./page-links.service.ts";

/**
 * "Copy short link" on staff pages: `/s/<code>` on the site. The permission
 * depends on the page the address names, so the service checks it.
 */
const pageLinksRoutes: RoutePlugin = async (app, options) => {
  const { signedIn } = createPermissionPreHandlers(options.database);
  const controller = createPageLinksController({
    service: createPageLinksService({ database: options.database }),
  });

  app.post(
    "/short-links",
    {
      preHandler: signedIn,
      config: { rateLimit: perAccount(60, "1 minute") },
      schema: {
        operationId: "createPageLink",
        tags: ["Links"],
        summary: "Make a short link to a page as it is shown",
        description: "The same address gives the same code again.",
        body: createPageLinkRequestSchema,
        response: {
          200: jsonResponse("The link's code.", pageLinkSchema),
          400: errorResponse("No short link can be made for this address"),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
        },
      },
    },
    controller.create,
  );

  app.get(
    "/short-links/:code",
    {
      preHandler: signedIn,
      config: { rateLimit: perAccount(120, "1 minute") },
      schema: {
        operationId: "openPageLink",
        tags: ["Links"],
        summary: "Where a short link leads",
        params: z.object({ code: z.string().max(32) }),
        response: {
          200: jsonResponse("The page's address.", pageLinkTargetSchema),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
          404: errorResponse("Link not found"),
        },
      },
    },
    controller.open,
  );
};

export default pageLinksRoutes;
