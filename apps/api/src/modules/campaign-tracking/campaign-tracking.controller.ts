import crypto from "node:crypto";

import type { FastifyReply, FastifyRequest } from "fastify";

import type {
  CampaignTrackingService,
  Visit,
} from "./campaign-tracking.service.ts";
import { isPreviewBot } from "./visit-channel.ts";
import {
  readVisitorId,
  setOfferCode,
  setVisitorId,
  visitorIdFor,
} from "./visit-cookie.ts";

export function createCampaignTrackingController(
  service: CampaignTrackingService,
) {
  async function recordVisit(
    request: FastifyRequest<{ Body: Visit }>,
    reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "private, no-store");
    if (isPreviewBot(request.headers["user-agent"])) return { offer: null };
    const { visitId } = request.body;
    const visitorId =
      readVisitorId(request) ??
      (visitId ? visitorIdFor(visitId) : crypto.randomUUID());
    const { offer, counted } = await service.recordVisit(request.body, {
      userId: request.user?.id ?? null,
      visitorId,
    });
    if (counted) setVisitorId(reply, visitorId);
    if (offer?.coupon?.state === "active") {
      setOfferCode(reply, offer.coupon.code);
    }
    return { offer };
  }

  async function getLinkOffer(
    request: FastifyRequest<{ Params: { linkId: string } }>,
    reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "private, no-store");
    const offer = await service.currentOffer(
      request.params.linkId,
      request.user?.id ?? null,
    );
    return { offer };
  }

  async function claimVisits(request: FastifyRequest) {
    const visitorId = readVisitorId(request);
    if (visitorId) await service.claimVisits(visitorId, request.user!.id);
    return { ok: true as const };
  }

  return { recordVisit, getLinkOffer, claimVisits };
}
