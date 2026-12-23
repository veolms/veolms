import { whatsAppCampaignVariablesSchema } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { z } from "zod";

import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { findLinkTarget } from "./campaign-link-target.ts";
import { linkKey, readLinkToken } from "./campaign-links.ts";
import * as repository from "./campaigns.repository.ts";
import { siteUrl } from "../marketing/marketing-render.ts";

/** Where a tapped button leads, or null when that is no longer known. */
async function destination(
  database: DatabaseExecutor,
  claims: NonNullable<ReturnType<typeof readLinkToken>>,
): Promise<string | null> {
  const campaign = await repository.findLinkCampaign(
    database,
    claims.kind === "test"
      ? { campaignId: claims.id }
      : { recipientId: claims.id },
  );
  const variables = whatsAppCampaignVariablesSchema.safeParse(
    campaign?.variables,
  );
  const target = variables.data?.links?.[linkKey(claims.place)];
  return target
    ? await findLinkTarget(database, target, variables.data!)
    : null;
}

/** The public page behind a WhatsApp message's tracked buttons. */
const linksRoutes: RoutePlugin = async (app, options) => {
  app.get(
    "/whatsapp/c/:token",
    {
      config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
      schema: {
        operationId: "openWhatsAppLink",
        tags: ["WhatsApp marketing"],
        summary: "A tracked button in a WhatsApp message",
        params: z.object({ token: z.string().max(100) }),
      },
    },
    async (request, reply) => {
      const claims = readLinkToken(request.params.token);
      const url = claims && (await destination(options.database, claims));
      // HEAD is a link checker looking, not a person tapping.
      if (claims?.kind === "recipient" && url && request.method === "GET") {
        await repository
          .recordClick(options.database, claims.id)
          .catch((error: unknown) =>
            request.log.warn({ err: error }, "Tap not recorded"),
          );
      }
      return reply
        .header("Cache-Control", "no-store, private")
        .redirect(url ?? siteUrl(), 302);
    },
  );
};

export default linksRoutes;
