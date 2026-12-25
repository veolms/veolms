import {
  addMarketingListPeopleRequestSchema,
  checkMarketingPeopleRequestSchema,
  checkMarketingPeopleResponseSchema,
  createMarketingListRequestSchema,
  marketingListPeopleResponseSchema,
  marketingListSchema,
  marketingListsQuerySchema,
  marketingListsResponseSchema,
  renameMarketingListRequestSchema,
} from "@veolms/contracts";
import { z } from "zod";

import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createMarketingListsService } from "./marketing-lists.service.ts";

const BASE = "/marketing/lists";
const tags = ["Marketing"];
/** Ten thousand people with long names. */
const bodyLimit = 6 * 1024 * 1024;
const refused = {
  401: errorResponse("Unauthorized"),
  403: errorResponse("Forbidden"),
};
const missing = { ...refused, 404: errorResponse("Not found") };
const removed = jsonResponse(
  "It is gone.",
  z.object({ deleted: z.literal(true) }),
);

/** Lists of people from outside, for email and WhatsApp campaigns. */
const marketingListsRoutes: RoutePlugin = async (app, options) => {
  const { requires } = createPermissionPreHandlers(options.database);
  const preHandler = requires("marketing.manage", "academy");
  const service = createMarketingListsService(options.database);
  const params = z.object({ listId: z.uuid() });
  const personParams = params.extend({ personId: z.uuid() });
  const list = jsonResponse("The list.", marketingListSchema);

  app.get(
    BASE,
    {
      preHandler,
      schema: {
        operationId: "listMarketingLists",
        tags,
        summary: "The saved lists, newest first",
        querystring: marketingListsQuerySchema,
        response: {
          200: jsonResponse("One page.", marketingListsResponseSchema),
          ...refused,
        },
      },
    },
    async (request) => await service.list(request.query),
  );
  app.post(
    `${BASE}/check`,
    {
      preHandler,
      bodyLimit,
      schema: {
        operationId: "checkMarketingPeople",
        tags,
        summary: "What would become of these rows, before they are saved",
        body: checkMarketingPeopleRequestSchema,
        response: {
          200: jsonResponse("The check.", checkMarketingPeopleResponseSchema),
          ...refused,
        },
      },
    },
    async (request) => await service.check(request.body),
  );
  app.post(
    BASE,
    {
      preHandler,
      bodyLimit,
      schema: {
        operationId: "createMarketingList",
        tags,
        summary: "Save people as a list",
        body: createMarketingListRequestSchema,
        response: {
          200: list,
          ...refused,
          409: errorResponse("There is nobody to add"),
        },
      },
    },
    async (request) =>
      await service.create(request.body, request.user?.id ?? null),
  );
  app.get(
    `${BASE}/:listId`,
    {
      preHandler,
      schema: {
        operationId: "getMarketingList",
        tags,
        summary: "One list",
        params,
        response: { 200: list, ...missing },
      },
    },
    async (request) => await service.get(request.params.listId),
  );
  app.patch(
    `${BASE}/:listId`,
    {
      preHandler,
      schema: {
        operationId: "renameMarketingList",
        tags,
        summary: "Rename a list",
        params,
        body: renameMarketingListRequestSchema,
        response: { 200: list, ...missing },
      },
    },
    async (request) =>
      await service.rename(request.params.listId, request.body.name),
  );
  app.delete(
    `${BASE}/:listId`,
    {
      preHandler,
      schema: {
        operationId: "deleteMarketingList",
        tags,
        summary: "Delete a list and its people",
        description:
          "Anyone of it still waiting in a campaign is not written to.",
        params,
        response: { 200: removed, ...missing },
      },
    },
    async (request) => {
      await service.remove(request.params.listId);
      return { deleted: true as const };
    },
  );
  app.get(
    `${BASE}/:listId/people`,
    {
      preHandler,
      schema: {
        operationId: "listMarketingListPeople",
        tags,
        summary: "The people of a list",
        params,
        querystring: marketingListsQuerySchema,
        response: {
          200: jsonResponse("One page.", marketingListPeopleResponseSchema),
          ...missing,
        },
      },
    },
    async (request) =>
      await service.people(request.params.listId, request.query),
  );
  app.post(
    `${BASE}/:listId/people`,
    {
      preHandler,
      bodyLimit,
      schema: {
        operationId: "addMarketingListPeople",
        tags,
        summary: "Add people to a list",
        params,
        body: addMarketingListPeopleRequestSchema,
        response: {
          200: list,
          ...missing,
          409: errorResponse("Nobody new, or the list is full"),
        },
      },
    },
    async (request) =>
      await service.addPeople(
        request.params.listId,
        request.body,
        request.user?.id ?? null,
      ),
  );
  app.delete(
    `${BASE}/:listId/people/:personId`,
    {
      preHandler,
      schema: {
        operationId: "removeMarketingListPerson",
        tags,
        summary: "Take someone off a list",
        params: personParams,
        response: { 200: removed, ...missing },
      },
    },
    async (request) => {
      await service.removePerson(
        request.params.listId,
        request.params.personId,
      );
      return { deleted: true as const };
    },
  );
};

export default marketingListsRoutes;
