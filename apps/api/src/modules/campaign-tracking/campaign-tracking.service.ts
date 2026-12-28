import crypto from "node:crypto";

import { siteSettings } from "@veolms/config";
import type {
  LinkOffer,
  recordVisitRequestSchema,
  VisitChannel,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import type { z } from "zod";

import { config } from "../../config.ts";
import { readTrackingToken } from "../marketing/marketing-tracking.ts";
import { readLinkToken } from "../whatsapp-marketing/campaign-links.ts";
import * as repository from "./campaign-tracking.repository.ts";
import { findOffer } from "./offer.ts";
import { SOURCE_WINDOW_MS } from "./order-source.ts";
import { channelOf, outsideReferrer } from "./visit-channel.ts";

export type Visit = z.output<typeof recordVisitRequestSchema>;

const LANDING_PATH_MAX_LENGTH = 200;

/** What the signed token of a message tells about a visit. */
interface MessageSource {
  channel: VisitChannel;
  userId?: string | null;
  emailId?: string;
  campaignId?: string;
  templateId?: string;
}

/** The page as it is kept: no query, and not the secret of a staff invitation. */
function landingPath(address: string): string {
  const path = address.split(/[?#]/u)[0]!;
  return path.startsWith("/invite/")
    ? "/invite"
    : path.slice(0, LANDING_PATH_MAX_LENGTH);
}

/** Our website's host and its www twin, which are no referrer. */
function ownHosts(): string[] {
  const host = new URL(siteSettings(config).webUrl).hostname;
  const bare = host.replace(/^www\./u, "");
  return [bare, `www.${bare}`];
}

export function createCampaignTrackingService({
  database,
  saveVisit,
  logger,
}: {
  database: Kysely<Database>;
  saveVisit: (visit: repository.VisitRow) => Promise<void>;
  logger: { warn(details: object, message: string): void };
}) {
  /** "test" for a campaign's own test message, which counts nothing. */
  async function readMessage(
    message: string,
  ): Promise<MessageSource | "test" | null> {
    const [kind, ...rest] = message.split(".");
    const token = rest.join(".");
    if (kind === "e") {
      const claims = readTrackingToken(token);
      if (claims?.kind !== "click") return null;
      const row = await repository.findEmailRecipient(
        database,
        claims.version === 2
          ? { recipientId: claims.recipientId }
          : { emailId: claims.emailId, userId: claims.userId },
      );
      return { channel: "email", userId: row?.user_id, emailId: row?.email_id };
    }
    const claims = kind === "w" ? readLinkToken(token) : null;
    if (!claims) return null;
    if (claims.kind === "test") {
      // A test names a campaign, or a template that was sent by itself.
      return (await repository.templateExists(database, claims.id))
        ? { channel: "whatsapp", templateId: claims.id }
        : "test";
    }
    const row = await repository.findWhatsAppRecipient(database, claims.id);
    return {
      channel: "whatsapp",
      userId: row?.user_id,
      campaignId: row?.campaign_id,
      templateId: row?.template_id,
    };
  }

  /**
   * What a link opened before gives this person now, on the course list:
   * over every course, also when the link itself opens a single one.
   */
  async function currentOffer(
    linkId: string,
    userId: string | null,
  ): Promise<LinkOffer | null> {
    const link = await repository.findActiveLink(database, linkId);
    return link
      ? await findOffer(database, { ...link, destination: "/courses" }, userId)
      : null;
  }

  async function recordVisit(
    visit: Visit,
    { userId, visitorId }: { userId: string | null; visitorId: string },
  ): Promise<{ offer: LinkOffer | null; counted: boolean }> {
    // Visits saved in one batch must keep the order they arrived in.
    const arrivedAt = new Date();
    const message = visit.message ? await readMessage(visit.message) : null;
    const link = visit.linkId
      ? await repository.findActiveLink(database, visit.linkId)
      : undefined;
    const offer = link ? await findOffer(database, link, userId) : null;
    if (message === "test") return { offer, counted: false };

    const { utm } = visit;
    const referrerHost = outsideReferrer(visit.referrerHost, ownHosts());
    // A button's address that lost its token still names its template.
    const templateId =
      message?.templateId ??
      (utm?.source === "whatsapp" && utm.content
        ? await repository.findTemplateIdByName(database, utm.content)
        : null);
    try {
      await saveVisit({
        // The page's own id for this arrival: asked again, it is not added.
        id: visit.visitId ?? crypto.randomUUID(),
        visitor_id: visitorId,
        user_id: userId ?? message?.userId ?? null,
        channel: channelOf({
          messageChannel: message?.channel,
          linkChannel: link?.channel as VisitChannel | null | undefined,
          utmSource: utm?.source,
          utmMedium: utm?.medium,
          referrerHost,
          tagged: Boolean(link || (utm && Object.values(utm).some(Boolean))),
        }),
        utm_source: utm?.source ?? null,
        utm_medium: utm?.medium ?? null,
        utm_campaign: utm?.campaign ?? null,
        utm_content: utm?.content ?? null,
        utm_term: utm?.term ?? null,
        referrer_host: referrerHost,
        landing_path: landingPath(visit.path),
        short_link_id: link?.id ?? null,
        whatsapp_template_id: templateId,
        whatsapp_campaign_id: message?.campaignId ?? null,
        marketing_email_id: message?.emailId ?? null,
        created_at: arrivedAt,
      });
    } catch (error) {
      // The visitor still gets the offer.
      logger.warn({ err: error }, "A visit was not saved");
    }
    return { offer, counted: true };
  }

  async function claimVisits(visitorId: string, userId: string): Promise<void> {
    await repository.claimVisits(
      database,
      visitorId,
      userId,
      new Date(Date.now() - SOURCE_WINDOW_MS),
    );
  }

  return { recordVisit, currentOffer, claimVisits };
}

export type CampaignTrackingService = ReturnType<
  typeof createCampaignTrackingService
>;
