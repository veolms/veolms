import {
  orderBumpDraftInputSchema,
  orderBumpOfferViewSchema,
  orderBumpParentTypeSchema,
} from "@veolms/contracts";
import { z } from "zod";
import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../../authorization/index.ts";
import { createOrderBumpService } from "./order-bump.service.ts";

/**
 * The owner's side of the order bump: one add-on offer per course or
 * bundle, edited as a draft and published as numbered versions.
 */
const orderBumpRoutes: RoutePlugin = async (app, options) => {
  const { requires } = createPermissionPreHandlers(options.database);
  const service = createOrderBumpService({
    database: options.database,
    services: options.services,
  });
  const read = requires("order_bump.read", "academy", "order_bump");
  const manage = requires("order_bump.manage", "academy", "order_bump");
  const tags = ["Commerce - Order bump"];
  const failures = {
    400: errorResponse("Invalid offer"),
    401: errorResponse("Unauthorized"),
    403: errorResponse("Forbidden"),
    404: errorResponse("Not found"),
  };
  const parentParams = z.object({
    parentType: orderBumpParentTypeSchema,
    parentId: z.uuid(),
  });
  const offerParams = z.object({ offerId: z.uuid() });
  const userIdOf = (request: { user?: { id: string } | null }) =>
    request.user?.id ?? null;

  app.get(
    "/order-bumps/by-parent/:parentType/:parentId",
    {
      preHandler: read,
      schema: {
        operationId: "getOrderBumpByParent",
        tags,
        summary: "The add-on offered on a course or bundle",
        params: parentParams,
        response: {
          200: jsonResponse(
            "The offer, or null when there is none.",
            orderBumpOfferViewSchema.nullable(),
          ),
          ...failures,
        },
      },
    },
    async (request) =>
      await service.getByParent(
        request.params.parentType,
        request.params.parentId,
      ),
  );

  app.put(
    "/order-bumps/by-parent/:parentType/:parentId/draft",
    {
      preHandler: manage,
      schema: {
        operationId: "saveOrderBumpDraft",
        tags,
        summary: "Save the draft of the add-on offered on a course or bundle",
        params: parentParams,
        body: orderBumpDraftInputSchema,
        response: {
          200: jsonResponse("The offer.", orderBumpOfferViewSchema),
          ...failures,
        },
      },
    },
    async (request) =>
      await service.saveDraft(
        request.params.parentType,
        request.params.parentId,
        request.body,
        userIdOf(request),
      ),
  );

  app.post(
    "/order-bumps/:offerId/publish",
    {
      preHandler: manage,
      schema: {
        operationId: "publishOrderBump",
        tags,
        summary: "Publish the draft as the next version",
        params: offerParams,
        response: {
          200: jsonResponse("The offer.", orderBumpOfferViewSchema),
          ...failures,
        },
      },
    },
    async (request) =>
      await service.publish(request.params.offerId, userIdOf(request)),
  );

  for (const [action, summary] of [
    ["pause", "Stop offering the add-on"],
    ["resume", "Offer the add-on again"],
    ["archive", "Retire the offer"],
  ] as const) {
    app.post(
      `/order-bumps/:offerId/${action}`,
      {
        preHandler: manage,
        schema: {
          operationId: `${action}OrderBump`,
          tags,
          summary,
          params: offerParams,
          response: {
            200: jsonResponse("The offer.", orderBumpOfferViewSchema),
            ...failures,
          },
        },
      },
      async (request) =>
        await service.transition(
          request.params.offerId,
          action,
          userIdOf(request),
        ),
    );
  }
};

export default orderBumpRoutes;
