import { siteSettings } from "@veolms/config";
import type { MarketingDesign } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { marketingEmail, type EmailContent } from "@veolms/services/email";

import { config } from "../../config.ts";
import { createAcademyBrandService } from "../academy/academy-brand.service.ts";
import { clickUrl, openPixelUrl } from "./marketing-tracking.ts";

/**
 * One marketing email for one person: the editor's preview, the test email
 * and each real send all come through here, so they look the same.
 */

function firstNameOf(fullName: string): string {
  return fullName.trim().split(/\s+/u)[0] ?? "";
}

export function siteUrl(): string {
  return siteSettings(config).webUrl.replace(/\/+$/u, "");
}

export function courseUrl(slug: string): string {
  return `${siteUrl()}/courses/${encodeURIComponent(slug)}/overview`;
}

/** The course page ready to buy: `?checkout=1`, with the coupon to try. */
export function checkoutUrl(slug: string, couponCode: string | null): string {
  return `${courseUrl(slug)}?checkout=1${
    couponCode ? `&coupon=${encodeURIComponent(couponCode)}` : ""
  }`;
}

export async function renderMarketingEmail(
  database: DatabaseExecutor,
  input: {
    subject: string;
    preheader: string;
    blocks: readonly unknown[];
    design?: MarketingDesign;
    person: { displayName: string | null; outside?: boolean };
    course: { title: string; slug: string } | null;
    /** Step 2's one-time code, shown above the first button. */
    generatedCoupon?: {
      code: string;
      percentOff: number;
      expiresAt: Date;
    } | null;
    /** A real send: links and the open are tracked, with an unsubscribe link. */
    tracking?: {
      recipientId: string;
      unsubscribeUrl: string;
    } | null;
  },
): Promise<EmailContent> {
  const brand = await createAcademyBrandService({ database }).getBrand();
  const tracking = input.tracking ?? null;
  const fullName = input.person.displayName?.trim() || null;
  return marketingEmail({
    academyName: brand.name,
    logoUrl: brand.logoUrl,
    subject: input.subject,
    preheader: input.preheader,
    blocks: input.blocks,
    ...(input.design ? { design: input.design } : {}),
    recipient: {
      firstName: firstNameOf(fullName ?? "") || null,
      fullName,
    },
    generatedCoupon: input.generatedCoupon ?? null,
    course: input.course
      ? {
          title: input.course.title,
          url: courseUrl(input.course.slug),
          checkoutUrl: checkoutUrl(input.course.slug, null),
        }
      : null,
    ...(tracking
      ? {
          linkFor: (linkNumber: number) =>
            clickUrl(tracking.recipientId, linkNumber),
          openPixelUrl: openPixelUrl(tracking.recipientId),
          unsubscribeUrl: tracking.unsubscribeUrl,
        }
      : {}),
    reason: input.person.outside
      ? `You're getting this email because you agreed to hear from ${brand.name}.`
      : `You're getting this email because you're a student of ${brand.name}.`,
  });
}
