import { whatsAppOffersSchema } from "@veolms/contracts";

import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createWhatsAppOffersService } from "./whatsapp-offers.service.ts";

/** The signed-in person's WhatsApp offers switch. */
const whatsappOffersRoutes: RoutePlugin = async (app, options) => {
  const { signedIn } = createPermissionPreHandlers(options.database);
  const service = createWhatsAppOffersService(options.database);

  app.get(
    "/notifications/whatsapp-offers",
    {
      preHandler: signedIn,
      schema: {
        operationId: "getWhatsAppOffers",
        tags: ["Notifications"],
        summary: "Whether you take offers on WhatsApp",
        response: {
          200: jsonResponse("Your choice.", whatsAppOffersSchema),
          401: errorResponse("Unauthorized"),
        },
      },
    },
    async (request) => await service.get(request.user!.id),
  );

  app.put(
    "/notifications/whatsapp-offers",
    {
      preHandler: signedIn,
      schema: {
        operationId: "setWhatsAppOffers",
        tags: ["Notifications"],
        summary: "Take or stop offers on WhatsApp",
        body: whatsAppOffersSchema,
        response: {
          200: jsonResponse("Your choice.", whatsAppOffersSchema),
          401: errorResponse("Unauthorized"),
          409: errorResponse("No verified mobile number."),
        },
      },
    },
    async (request) => await service.set(request.user!.id, request.body.agreed),
  );
};

export default whatsappOffersRoutes;
