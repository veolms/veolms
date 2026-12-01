import { z } from "zod";
import { config } from "../../../../config.ts";
import { errorResponse } from "../../../../lib/errors.ts";
import { perAddress } from "../../../../lib/rate-limits.ts";
import { jsonResponse } from "../../../../lib/responses.ts";
import type { RoutePlugin } from "../../../../lib/route-plugin.ts";
import { createPayGlocalNoticeController } from "./payglocal-notice.controller.ts";
import { createPayGlocalNoticeService } from "./payglocal-notice.service.ts";

const BODY_LIMIT_BYTES = 32 * 1024;

/**
 * Where PayGlocal reaches us: its server's notices and the buyer's browser
 * coming back. Neither is signed in a way that proves a payment, so neither
 * is believed (payglocal-notice.service.ts).
 */
const payGlocalNoticeRoutes: RoutePlugin = async (app, options) => {
  const controller = createPayGlocalNoticeController({
    service: createPayGlocalNoticeService({
      database: options.database,
      paymentGateways: options.services.paymentGateways,
      logger: app.log,
      webUrl: config.WEB_URL,
    }),
  });

  app.post(
    "/webhooks/payglocal/:secret",
    {
      bodyLimit: BODY_LIMIT_BYTES,
      // The address holds a secret: no line per request.
      logLevel: "warn",
      config: { rateLimit: perAddress(300, "1 minute") },
      schema: {
        operationId: "receivePayGlocalNotice",
        tags: ["Commerce - Webhooks"],
        summary: "A notice from PayGlocal that a payment changed",
        description:
          "The notice is not signed and nothing in it is believed. It has the payment it names asked about at PayGlocal, and settled by the answer.",
        params: z.object({ secret: z.string().min(1).max(100) }),
        response: {
          200: jsonResponse("Noted", z.object({ received: z.boolean() })),
          404: errorResponse("Not found"),
        },
      },
    },
    controller.receiveNotice,
  );

  await app.register(async (returns) => {
    // PayGlocal's page posts a form here. Nothing in it is read.
    returns.removeAllContentTypeParsers();
    returns.addContentTypeParser(
      "*",
      { parseAs: "buffer", bodyLimit: BODY_LIMIT_BYTES },
      (_request, _body, done) => done(null, undefined),
    );
    returns.route({
      method: ["GET", "POST"],
      url: "/payments/return/payglocal/:orderId",
      bodyLimit: BODY_LIMIT_BYTES,
      // The address can hold PayGlocal's token.
      logLevel: "warn",
      config: { rateLimit: perAddress(120, "1 minute") },
      schema: { hide: true },
      handler: controller.returnBuyer,
    });
  });
};

export default payGlocalNoticeRoutes;
