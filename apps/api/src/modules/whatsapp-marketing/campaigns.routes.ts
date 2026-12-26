import {
  createWhatsAppCampaignRequestSchema,
  marketingAudiencePreviewResponseSchema,
  marketingLeadsQuerySchema,
  marketingLeadsResponseSchema,
  marketingOverviewQuerySchema,
  marketingOverviewSchema,
  scheduleWhatsAppCampaignRequestSchema,
  sendWhatsAppTemplateRequestSchema,
  sendWhatsAppTestRequestSchema,
  updateWhatsAppCampaignRequestSchema,
  whatsAppAudienceCountRequestSchema,
  whatsAppAudienceCountResponseSchema,
  whatsAppAudiencePreviewRequestSchema,
  whatsAppCampaignListQuerySchema,
  whatsAppCampaignListResponseSchema,
  whatsAppCampaignReportResponseSchema,
  whatsAppCampaignSchema,
  whatsAppCampaignTestResponseSchema,
  whatsAppDeletedResponseSchema,
  whatsAppMarketingStatusResponseSchema,
  whatsAppRecipientListQuerySchema,
  whatsAppRecipientListResponseSchema,
} from "@veolms/contracts";
import { z } from "zod";

import { errorResponse } from "../../lib/errors.ts";
import { perAccount } from "../../lib/rate-limits.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createCampaignsController } from "./campaigns.controller.ts";
import { createCampaignsService } from "./campaigns.service.ts";
import { tapWriter } from "./tap-writer.ts";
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
};

/** The number's status, audiences and campaigns. */
const campaignsRoutes: RoutePlugin = async (app, options) => {
  const { requires } = createPermissionPreHandlers(options.database);
  const preHandler = requires("marketing.manage", "platform");
  const taps = tapWriter(app, options.database);
  /** For the numbers: taps still waiting are saved first. */
  const withLatest = [preHandler, async () => await taps.flush()].flat();
  const controller = createCampaignsController(
    createCampaignsService(
      createWhatsAppMarketingContext({
        database: options.database,
        services: options.services,
        logger: app.log,
      }),
    ),
  );
  const params = z.object({ id: z.uuid() });
  const campaign = jsonResponse("The campaign.", whatsAppCampaignSchema);

  app.get(
    `${BASE}/status`,
    {
      preHandler,
      schema: {
        operationId: "getWhatsAppMarketingStatus",
        tags,
        summary: "The number, today's limit and whether sending is on",
        response: {
          200: jsonResponse("Status.", whatsAppMarketingStatusResponseSchema),
          ...refused,
        },
      },
    },
    controller.status,
  );
  app.post(
    `${BASE}/audience/count`,
    {
      preHandler: withLatest,
      schema: {
        operationId: "countWhatsAppAudience",
        tags,
        summary: "How many an audience reaches, and who is left out",
        body: whatsAppAudienceCountRequestSchema,
        response: {
          200: jsonResponse("Counts.", whatsAppAudienceCountResponseSchema),
          ...refused,
        },
      },
    },
    controller.countAudience,
  );
  app.post(
    `${BASE}/audience/preview`,
    {
      preHandler: withLatest,
      schema: {
        operationId: "previewWhatsAppAudience",
        tags,
        summary: "The people an audience reaches, and who is left out and why",
        body: whatsAppAudiencePreviewRequestSchema,
        response: {
          200: jsonResponse(
            "One page of people.",
            marketingAudiencePreviewResponseSchema,
          ),
          ...refused,
        },
      },
    },
    controller.previewAudience,
  );
  app.get(
    `${BASE}/overview`,
    {
      preHandler: withLatest,
      schema: {
        operationId: "getWhatsAppMarketingOverview",
        tags,
        summary: "What was sent lately, and what came of it",
        querystring: marketingOverviewQuerySchema,
        response: {
          200: jsonResponse("The numbers.", marketingOverviewSchema),
          ...refused,
        },
      },
    },
    controller.overview,
  );

  app.get(
    `${BASE}/leads`,
    {
      preHandler: withLatest,
      schema: {
        operationId: "listWhatsAppMarketingLeads",
        tags,
        summary: "People who tapped or replied and have not bought since",
        querystring: marketingLeadsQuerySchema,
        response: {
          200: jsonResponse(
            "Leads, the latest first.",
            marketingLeadsResponseSchema,
          ),
          ...refused,
        },
      },
    },
    controller.leads,
  );

  app.get(
    `${BASE}/campaigns`,
    {
      preHandler: withLatest,
      schema: {
        operationId: "listWhatsAppCampaigns",
        tags,
        summary: "List campaigns",
        querystring: whatsAppCampaignListQuerySchema,
        response: {
          200: jsonResponse(
            "Campaigns, newest first.",
            whatsAppCampaignListResponseSchema,
          ),
          ...refused,
        },
      },
    },
    controller.list,
  );
  app.post(
    `${BASE}/campaigns`,
    {
      preHandler,
      schema: {
        operationId: "createWhatsAppCampaign",
        tags,
        summary: "Create a campaign",
        body: createWhatsAppCampaignRequestSchema,
        response: { 200: campaign, ...changeRefused },
      },
    },
    controller.create,
  );
  app.get(
    `${BASE}/campaigns/:id`,
    {
      preHandler: withLatest,
      schema: {
        operationId: "getWhatsAppCampaign",
        tags,
        summary: "Get a campaign",
        params,
        response: { 200: campaign, ...changeRefused },
      },
    },
    controller.get,
  );
  app.patch(
    `${BASE}/campaigns/:id`,
    {
      preHandler,
      schema: {
        operationId: "updateWhatsAppCampaign",
        tags,
        summary: "Change a draft campaign",
        params,
        body: updateWhatsAppCampaignRequestSchema,
        response: { 200: campaign, ...changeRefused },
      },
    },
    controller.update,
  );
  app.delete(
    `${BASE}/campaigns/:id`,
    {
      preHandler,
      schema: {
        operationId: "deleteWhatsAppCampaign",
        tags,
        summary: "Delete a campaign",
        params,
        response: {
          200: jsonResponse("Deleted.", whatsAppDeletedResponseSchema),
          ...changeRefused,
        },
      },
    },
    controller.remove,
  );

  const actions = [
    ["duplicate", "duplicateWhatsAppCampaign", "Copy to a new draft"],
    ["send", "sendWhatsAppCampaign", "Send now"],
    ["unschedule", "unscheduleWhatsAppCampaign", "Back to a draft, to edit"],
    ["pause", "pauseWhatsAppCampaign", "Pause"],
    ["resume", "resumeWhatsAppCampaign", "Resume"],
    ["cancel", "cancelWhatsAppCampaign", "Cancel"],
  ] as const;
  for (const [action, operationId, summary] of actions) {
    app.post(
      `${BASE}/campaigns/:id/${action}`,
      {
        preHandler,
        schema: {
          operationId,
          tags,
          summary,
          params,
          response: { 200: campaign, ...changeRefused },
        },
      },
      controller[action],
    );
  }

  app.post(
    `${BASE}/campaigns/:id/schedule`,
    {
      preHandler,
      schema: {
        operationId: "scheduleWhatsAppCampaign",
        tags,
        summary: "Send later",
        params,
        body: scheduleWhatsAppCampaignRequestSchema,
        response: { 200: campaign, ...changeRefused },
      },
    },
    controller.schedule,
  );
  app.post(
    `${BASE}/campaigns/:id/test`,
    {
      preHandler,
      config: { rateLimit: perAccount(10, "1 minute") },
      schema: {
        operationId: "testWhatsAppCampaign",
        tags,
        summary: "Send a test, to your own number or one given",
        params,
        body: sendWhatsAppTestRequestSchema,
        response: {
          200: jsonResponse("Sent.", whatsAppCampaignTestResponseSchema),
          429: errorResponse("Today's limit is used up."),
          ...changeRefused,
        },
      },
    },
    controller.test,
  );
  app.post(
    `${BASE}/templates/:id/send`,
    {
      preHandler,
      config: { rateLimit: perAccount(10, "1 minute") },
      schema: {
        operationId: "sendWhatsAppTemplate",
        tags,
        summary: "Send an approved template to one number",
        params,
        body: sendWhatsAppTemplateRequestSchema,
        response: {
          200: jsonResponse("Sent.", whatsAppCampaignTestResponseSchema),
          429: errorResponse("Today's limit is used up."),
          ...changeRefused,
        },
      },
    },
    controller.sendTemplate,
  );
  app.get(
    `${BASE}/campaigns/:id/report`,
    {
      preHandler: withLatest,
      schema: {
        operationId: "getWhatsAppCampaignReport",
        tags,
        summary: "Results of a campaign",
        params,
        response: {
          200: jsonResponse("Report.", whatsAppCampaignReportResponseSchema),
          ...changeRefused,
        },
      },
    },
    controller.report,
  );
  app.get(
    `${BASE}/campaigns/:id/recipients`,
    {
      preHandler: withLatest,
      schema: {
        operationId: "listWhatsAppCampaignRecipients",
        tags,
        summary: "People of a campaign",
        params,
        querystring: whatsAppRecipientListQuerySchema,
        response: {
          200: jsonResponse("People.", whatsAppRecipientListResponseSchema),
          ...changeRefused,
        },
      },
    },
    controller.recipients,
  );
};

export default campaignsRoutes;
