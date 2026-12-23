import {
  WHATSAPP_COPY_CODE_KEY,
  type WhatsAppCampaignVariables,
  type WhatsAppLinkTarget,
} from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";

import {
  checkoutUrl,
  courseUrl,
  siteUrl,
} from "../marketing/marketing-render.ts";

/**
 * The address a tracked button leads to now, so a page renamed after the
 * message went out still opens. Null when the course or workshop is gone.
 */
export async function findLinkTarget(
  database: DatabaseExecutor,
  target: WhatsAppLinkTarget,
  variables: WhatsAppCampaignVariables,
): Promise<string | null> {
  if (target.to === "address") return target.url;
  if (target.to === "workshop") {
    const workshop = await database
      .selectFrom("workshops")
      .select("slug")
      .where("id", "=", target.workshopId)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    return workshop
      ? `${siteUrl()}/workshops/${encodeURIComponent(workshop.slug)}`
      : null;
  }
  const course = await database
    .selectFrom("courses")
    .select("slug")
    .where("id", "=", target.courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  if (!course) return null;
  if (!target.checkout) return courseUrl(course.slug);
  const code = variables.values[WHATSAPP_COPY_CODE_KEY];
  return checkoutUrl(course.slug, code?.source === "text" ? code.value : null);
}
