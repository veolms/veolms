import {
  createMarketingEmailTemplateRequestSchema,
  MARKETING_TEMPLATE_KEYS,
  marketingEmailContentSchema,
  marketingEmailTemplateSchema,
  marketingEmailTemplatesQuerySchema,
  marketingEmailTemplatesResponseSchema,
  updateMarketingEmailTemplateRequestSchema,
} from "@veolms/contracts";
import { z } from "zod";

import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createEmailTemplatesService } from "./email-templates.service.ts";

const BASE = "/marketing/email-templates";
const tags = ["Marketing"];
const refused = {
  401: errorResponse("Unauthorized"),
  403: errorResponse("Forbidden"),
};
const missing = { ...refused, 404: errorResponse("Not found") };

/** The academy's own email templates, for campaigns and automations. */
const emailTemplatesRoutes: RoutePlugin = async (app, options) => {
  const { requires } = createPermissionPreHandlers(options.database);
  const preHandler = requires("marketing.manage", "academy");
  const service = createEmailTemplatesService(options.database);
  const params = z.object({ templateId: z.uuid() });
  const template = jsonResponse("The template.", marketingEmailTemplateSchema);

  app.get(
    BASE,
    {
      preHandler,
      schema: {
        operationId: "listMarketingEmailTemplates",
        tags,
        summary: "The academy's email templates",
        querystring: marketingEmailTemplatesQuerySchema,
        response: {
          200: jsonResponse("One page.", marketingEmailTemplatesResponseSchema),
          ...refused,
        },
      },
    },
    async (request) => await service.list(request.query),
  );
  app.post(
    BASE,
    {
      preHandler,
      schema: {
        operationId: "createMarketingEmailTemplate",
        tags,
        summary: "A new template from a ready-made one, another or an email",
        body: createMarketingEmailTemplateRequestSchema,
        response: { 200: template, ...missing },
      },
    },
    async (request) =>
      await service.create(request.body, request.user?.id ?? null),
  );
  app.get(
    `${BASE}/ready/:key`,
    {
      preHandler,
      schema: {
        operationId: "getReadyMarketingEmailTemplate",
        tags,
        summary: "What a ready-made template holds",
        params: z.object({ key: z.enum(MARKETING_TEMPLATE_KEYS) }),
        response: {
          200: jsonResponse("Its content.", marketingEmailContentSchema),
          ...refused,
        },
      },
    },
    async (request) => service.ready(request.params.key),
  );
  app.get(
    `${BASE}/:templateId`,
    {
      preHandler,
      schema: {
        operationId: "getMarketingEmailTemplate",
        tags,
        summary: "One template",
        params,
        response: { 200: template, ...missing },
      },
    },
    async (request) => await service.get(request.params.templateId),
  );
  app.patch(
    `${BASE}/:templateId`,
    {
      preHandler,
      schema: {
        operationId: "updateMarketingEmailTemplate",
        tags,
        summary: "Change a template",
        description: "Emails already made from it stay as they are.",
        params,
        body: updateMarketingEmailTemplateRequestSchema,
        response: { 200: template, ...missing },
      },
    },
    async (request) =>
      await service.update(request.params.templateId, request.body),
  );
  app.delete(
    `${BASE}/:templateId`,
    {
      preHandler,
      schema: {
        operationId: "deleteMarketingEmailTemplate",
        tags,
        summary: "Delete a template",
        description: "Emails already made from it stay as they are.",
        params,
        response: {
          200: jsonResponse(
            "It is gone.",
            z.object({ deleted: z.literal(true) }),
          ),
          ...missing,
        },
      },
    },
    async (request) => {
      await service.remove(request.params.templateId);
      return { deleted: true as const };
    },
  );
};

export default emailTemplatesRoutes;
