import {
  deleteWhatsAppTemplateQuerySchema,
  duplicateWhatsAppTemplateRequestSchema,
  getWhatsAppTemplateQuerySchema,
  whatsAppDeletedResponseSchema,
  whatsAppMediaPresignRequestSchema,
  whatsAppMediaPresignResponseSchema,
  whatsAppMediaResponseSchema,
  whatsAppTemplateDetailSchema,
  whatsAppTemplateDraftSchema,
  whatsAppTemplateListQuerySchema,
  whatsAppTemplateListResponseSchema,
  whatsAppTemplateSyncResponseSchema,
} from "@veolms/contracts";
import { z } from "zod";

import { errorResponse } from "../../lib/errors.ts";
import { perAccount } from "../../lib/rate-limits.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createTemplateMediaService } from "./template-media.service.ts";
import { createTemplatesController } from "./templates.controller.ts";
import { createTemplatesService } from "./templates.service.ts";
import { createWhatsAppMarketingContext } from "./whatsapp-marketing.context.ts";

const BASE = "/marketing/whatsapp";
const tags = ["WhatsApp marketing"];
const refused = {
  401: errorResponse("Unauthorized"),
  403: errorResponse("Forbidden"),
};
const changeRefused = {
  ...refused,
  404: errorResponse("Not found."),
  409: errorResponse("Not possible now; the message says why."),
  422: errorResponse("The template breaks a rule, or Meta refused it."),
};

/** Message templates and their header files. */
const templatesRoutes: RoutePlugin = async (app, options) => {
  const { requires } = createPermissionPreHandlers(options.database);
  const preHandler = requires("marketing.manage", "platform");
  // Who answers WhatsApp picks an approved template in a chat.
  const reading = requires(["marketing.manage", "whatsapp.answer"], "platform");
  const context = createWhatsAppMarketingContext({
    database: options.database,
    services: options.services,
    logger: app.log,
  });
  const media = createTemplateMediaService(context);
  const controller = createTemplatesController(
    createTemplatesService(context, media),
    media,
  );
  const params = z.object({ id: z.uuid() });
  const detail = jsonResponse("The template.", whatsAppTemplateDetailSchema);

  app.get(
    `${BASE}/templates`,
    {
      preHandler: reading,
      schema: {
        operationId: "listWhatsAppTemplates",
        tags,
        summary: "List templates",
        querystring: whatsAppTemplateListQuerySchema,
        response: {
          200: jsonResponse(
            "Templates, last changed first.",
            whatsAppTemplateListResponseSchema,
          ),
          ...refused,
        },
      },
    },
    controller.list,
  );
  app.get(
    `${BASE}/templates/:id`,
    {
      preHandler: reading,
      schema: {
        operationId: "getWhatsAppTemplate",
        tags,
        summary: "Get a template",
        params,
        querystring: getWhatsAppTemplateQuerySchema,
        response: { 200: detail, ...changeRefused },
      },
    },
    controller.get,
  );
  app.post(
    `${BASE}/templates`,
    {
      preHandler,
      schema: {
        operationId: "createWhatsAppTemplate",
        tags,
        summary: "Save a new draft",
        body: whatsAppTemplateDraftSchema,
        response: { 200: detail, ...changeRefused },
      },
    },
    controller.create,
  );
  app.patch(
    `${BASE}/templates/:id`,
    {
      preHandler,
      schema: {
        operationId: "updateWhatsAppTemplate",
        tags,
        summary: "Change a draft",
        params,
        body: whatsAppTemplateDraftSchema,
        response: { 200: detail, ...changeRefused },
      },
    },
    controller.update,
  );
  app.post(
    `${BASE}/templates/:id/submit`,
    {
      preHandler,
      config: { rateLimit: perAccount(30, "1 minute") },
      schema: {
        operationId: "submitWhatsAppTemplate",
        tags,
        summary: "Submit for Meta's review",
        description:
          "Creates the template at Meta, or edits an active, rejected or paused one. Meta allows an active template one edit a day and ten in 30 days.",
        params,
        body: whatsAppTemplateDraftSchema,
        response: { 200: detail, ...changeRefused },
      },
    },
    controller.submit,
  );
  app.post(
    `${BASE}/templates/:id/duplicate`,
    {
      preHandler,
      schema: {
        operationId: "duplicateWhatsAppTemplate",
        tags,
        summary: "Copy a template to a new name or language",
        params,
        body: duplicateWhatsAppTemplateRequestSchema,
        response: { 200: detail, ...changeRefused },
      },
    },
    controller.duplicate,
  );
  app.delete(
    `${BASE}/templates/:id`,
    {
      preHandler,
      schema: {
        operationId: "deleteWhatsAppTemplate",
        tags,
        summary: "Delete a template",
        params,
        querystring: deleteWhatsAppTemplateQuerySchema,
        response: {
          200: jsonResponse("Deleted.", whatsAppDeletedResponseSchema),
          ...changeRefused,
        },
      },
    },
    controller.remove,
  );
  app.post(
    `${BASE}/templates/sync`,
    {
      preHandler,
      config: { rateLimit: perAccount(10, "1 minute") },
      schema: {
        operationId: "syncWhatsAppTemplates",
        tags,
        summary: "Refresh the list from Meta",
        response: {
          200: jsonResponse(
            "What changed.",
            whatsAppTemplateSyncResponseSchema,
          ),
          ...changeRefused,
        },
      },
    },
    controller.sync,
  );
  app.post(
    `${BASE}/media/presign`,
    {
      preHandler,
      schema: {
        operationId: "presignWhatsAppMedia",
        tags,
        summary: "Get an upload address for a header file",
        body: whatsAppMediaPresignRequestSchema,
        response: {
          200: jsonResponse(
            "Where to upload.",
            whatsAppMediaPresignResponseSchema,
          ),
          400: errorResponse("Wrong type or too large."),
          ...refused,
        },
      },
    },
    controller.presignMedia,
  );
  app.post(
    `${BASE}/media/:mediaId/complete`,
    {
      preHandler,
      schema: {
        operationId: "completeWhatsAppMedia",
        tags,
        summary: "Check an uploaded header file",
        params: z.object({ mediaId: z.uuid() }),
        response: {
          200: jsonResponse("The file.", whatsAppMediaResponseSchema),
          400: errorResponse("Missing, too large or not what it says."),
          404: errorResponse("Not found."),
          ...refused,
        },
      },
    },
    controller.completeMedia,
  );
};

export default templatesRoutes;
