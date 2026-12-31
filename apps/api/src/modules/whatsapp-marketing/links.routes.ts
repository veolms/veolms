import { whatsAppCampaignVariablesSchema } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { z } from "zod";

import { config } from "../../config.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import {
  isPreviewBot,
  utmWord,
  withSource,
} from "../campaign-tracking/index.ts";
import { isFromWebsiteWorker } from "../links/index.ts";
import { findLinkTarget } from "./campaign-link-target.ts";
import { linkKey, readLinkToken } from "./campaign-links.ts";
import * as repository from "./campaigns.repository.ts";
import { tapWriter } from "./tap-writer.ts";
import { siteUrl } from "../marketing/marketing-render.ts";

/** Where a tapped button leads, or null when that is no longer known. */
async function destination(
  database: DatabaseExecutor,
  claims: NonNullable<ReturnType<typeof readLinkToken>>,
  token: string,
): Promise<string | null> {
  const tracked = (url: string, content: string, campaign?: string) =>
    withSource(
      url,
      {
        source: "whatsapp",
        medium: "message",
        campaign,
        content,
        message: `w.${token}`,
      },
      siteUrl(),
    );
  const campaign = await repository.findLinkCampaign(
    database,
    claims.kind === "test"
      ? { campaignId: claims.id }
      : { recipientId: claims.id },
  );
  if (!campaign) {
    // A template sent by itself opens the home page, credited to it.
    const template =
      claims.kind === "test"
        ? await repository.findLinkTemplate(database, claims.id)
        : undefined;
    return template ? tracked(siteUrl(), template.name) : null;
  }
  const variables = whatsAppCampaignVariablesSchema.safeParse(
    campaign.variables,
  );
  const target = variables.data?.links?.[linkKey(claims.place)];
  const url = target
    ? await findLinkTarget(database, target, variables.data!)
    : null;
  // A campaign's test message counts nothing, so its address says nothing.
  if (!url || claims.kind === "test") return url;
  return tracked(url, campaign.template_name, utmWord(campaign.name));
}

/** The public page behind a WhatsApp message's tracked buttons. */
const linksRoutes: RoutePlugin = async (app, options) => {
  const taps = tapWriter(app, options.database);
  app.get(
    "/whatsapp/c/:token",
    {
      config: {
        rateLimit: {
          max: 120,
          timeWindow: "1 minute",
          // It asks for everyone who taps, from the same few addresses.
          allowList: (request) =>
            isFromWebsiteWorker(request, config.SHORT_LINKS_VISIT_KEY),
        },
      },
      schema: {
        operationId: "openWhatsAppLink",
        tags: ["WhatsApp marketing"],
        summary: "A tracked button in a WhatsApp message",
        params: z.object({ token: z.string().max(100) }),
      },
    },
    async (request, reply) => {
      const claims = readLinkToken(request.params.token);
      const url =
        claims &&
        (await destination(options.database, claims, request.params.token));
      // HEAD is a link checker looking, and a preview is no person tapping.
      if (
        claims?.kind === "recipient" &&
        url &&
        request.method === "GET" &&
        !isPreviewBot(request.headers["user-agent"])
      ) {
        taps.add({ recipientId: claims.id, at: new Date() });
      }
      return reply
        .header("Cache-Control", "no-store, private")
        .redirect(url ?? siteUrl(), 302);
    },
  );
};

export default linksRoutes;
