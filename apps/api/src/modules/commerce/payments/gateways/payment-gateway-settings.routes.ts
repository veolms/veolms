import {
  checkPaymentGatewayResponseSchema,
  connectPayGlocalRequestSchema,
  paymentGatewayRoutingSchema,
  paymentGatewaySettingsSchema,
} from "@veolms/contracts";
import { errorResponse } from "../../../../lib/errors.ts";
import { perAccount } from "../../../../lib/rate-limits.ts";
import { jsonResponse } from "../../../../lib/responses.ts";
import type { RoutePlugin } from "../../../../lib/route-plugin.ts";
import { createCommerceContext } from "../../shared/commerce.context.ts";
import { bindAcademyGateways } from "./academy-gateways.ts";
import { createPaymentGatewaySettingsController } from "./payment-gateway-settings.controller.ts";
import { createPaymentGatewaySettingsService } from "./payment-gateway-settings.service.ts";

const tags = ["Commerce - Payment Gateways"];
const errors = {
  400: errorResponse("Invalid request, or keys that were not accepted"),
  401: errorResponse("Unauthorized"),
  403: errorResponse("Forbidden - payment.gateway.manage required"),
  409: errorResponse("Not possible as things are set up now"),
};

/** Platform → Payments: connected gateways, and who takes which payments. */
const paymentGatewaySettingsRoutes: RoutePlugin = async (app, options) => {
  bindAcademyGateways(options.database, app.log);
  const ctx = createCommerceContext(options);
  const controller = createPaymentGatewaySettingsController({
    service: createPaymentGatewaySettingsService({
      database: options.database,
      paymentGateways: options.services.paymentGateways,
      logger: app.log,
    }),
  });
  const manage = ctx.requires("payment.gateway.manage");
  const settings = jsonResponse(
    "Payment gateway settings",
    paymentGatewaySettingsSchema,
  );

  app.get(
    "/payments/gateways",
    {
      preHandler: manage,
      schema: {
        operationId: "getPaymentGatewaySettings",
        tags,
        summary: "Connected payment gateways and the choice per region",
        response: { 200: settings, ...errors },
      },
    },
    controller.getSettings,
  );

  app.put(
    "/payments/gateways/payglocal",
    {
      preHandler: manage,
      config: { rateLimit: perAccount(10, "1 minute") },
      schema: {
        operationId: "connectPayGlocal",
        tags,
        summary: "Connect PayGlocal, or replace its keys",
        description:
          "The details are checked with PayGlocal before they are stored, encrypted. Keys are write-only and never returned. Replaced keys are kept for the payments made with them.",
        body: connectPayGlocalRequestSchema,
        response: { 200: settings, ...errors },
      },
    },
    controller.connectPayGlocal,
  );

  app.post(
    "/payments/gateways/payglocal/check",
    {
      preHandler: manage,
      config: { rateLimit: perAccount(10, "1 minute") },
      schema: {
        operationId: "checkPayGlocal",
        tags,
        summary: "Ask PayGlocal whether the connected keys still work",
        response: {
          200: jsonResponse("What it said", checkPaymentGatewayResponseSchema),
          ...errors,
          404: errorResponse("PayGlocal is not connected"),
        },
      },
    },
    controller.checkPayGlocal,
  );

  app.delete(
    "/payments/gateways/payglocal",
    {
      preHandler: manage,
      config: { rateLimit: perAccount(10, "1 minute") },
      schema: {
        operationId: "disconnectPayGlocal",
        tags,
        summary: "Disconnect PayGlocal",
        description:
          "Refused while payments of a region are given to it. Its keys are kept for the payments made with them.",
        response: {
          200: settings,
          ...errors,
          404: errorResponse("PayGlocal is not connected"),
        },
      },
    },
    controller.disconnectPayGlocal,
  );

  app.put(
    "/payments/gateway-routing",
    {
      preHandler: manage,
      config: { rateLimit: perAccount(20, "1 minute") },
      schema: {
        operationId: "savePaymentGatewayRouting",
        tags,
        summary: "Choose the gateway for each region's payments",
        description:
          "Applies to new payments. One already started stays with its gateway, and so do its status checks and refunds. Null: the server's own rule.",
        body: paymentGatewayRoutingSchema,
        response: { 200: settings, ...errors },
      },
    },
    controller.saveRouting,
  );
};

export default paymentGatewaySettingsRoutes;
