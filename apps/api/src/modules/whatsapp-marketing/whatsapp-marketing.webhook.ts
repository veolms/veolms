/**
 * What Meta's deliveries mean for templates and campaigns. Given to the
 * WhatsApp module's service where deliveries are processed.
 */
import type { DatabaseExecutor } from "@veolms/database";
import { mapWhatsAppError } from "@veolms/services";

import type {
  WebhookTemplateEvent,
  WhatsAppEventListener,
} from "../whatsapp/index.ts";
import * as campaigns from "./campaigns.repository.ts";
import {
  fromMetaQuality,
  fromMetaReason,
  fromMetaStatus,
} from "./meta-status.ts";
import * as templates from "./templates.repository.ts";
import type { TemplateRow } from "./templates.repository.ts";

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value ? value.slice(0, 500) : undefined;

const PAUSED_BY: Partial<Record<string, string>> = {
  paused: "Meta paused the template.",
  disabled: "Meta disabled the template.",
};

/** The template's new columns for one event, or null to leave it. */
function changes(
  row: TemplateRow,
  event: WebhookTemplateEvent,
): templates.TemplateValues | null {
  const { value } = event;
  if (event.field === "message_template_quality_update") {
    return { quality: fromMetaQuality(text(value.new_quality_score)) };
  }
  if (event.field === "template_category_update") {
    // "correct_category": a change is coming. "previous_category": it
    // happened.
    const next = text(value.correct_category);
    if (next) {
      return {
        status_detail: `Meta will change the category to ${next.toLowerCase()}.`,
      };
    }
    const previous = text(value.previous_category)?.toLowerCase();
    const category = text(value.new_category)?.toLowerCase();
    if (
      !previous ||
      (category !== "marketing" &&
        category !== "utility" &&
        category !== "authentication")
    ) {
      return null;
    }
    return {
      category,
      status_detail: `Meta changed the category from ${previous} to ${category}.`,
      ...(row.draft
        ? { draft: JSON.stringify({ ...(row.draft as object), category }) }
        : {}),
    };
  }
  const status = fromMetaStatus(text(value.event));
  const info = (value.rejection_info ?? value.other_info ?? {}) as Record<
    string,
    unknown
  >;
  const detail =
    text(info.recommendation) ?? text(info.description) ?? text(info.title);
  if (!status) return detail ? { status_detail: detail } : null;
  return {
    status,
    rejection_reason:
      status === "rejected"
        ? (fromMetaReason(text(value.reason)) ?? text(info.reason) ?? null)
        : null,
    status_detail: detail ?? null,
    ...(row.meta_template_id ? {} : { meta_template_id: event.templateId }),
  };
}

export function createWhatsAppMarketingWebhookListener(): WhatsAppEventListener {
  return {
    async messageStatuses(executor: DatabaseExecutor, statuses) {
      await campaigns.applyRecipientStatuses(
        executor,
        statuses.map((status) => ({
          waMessageId: status.waMessageId,
          recipientId: status.reference,
          status: status.status,
          at: status.at,
          ...(status.status === "failed"
            ? {
                errorCode: mapWhatsAppError(status.errorMetaCode),
                errorMessage:
                  status.errorMessage?.slice(0, 500) ?? "Not delivered",
              }
            : {}),
        })),
      );
    },
    async replied(executor, replies) {
      await campaigns.markResponses(executor, "replied_at", replies);
    },
    async stopped(executor, stops) {
      await campaigns.markResponses(executor, "stopped_at", stops);
    },
    async templateEvent(executor, event) {
      const row = await templates.findTemplateForMeta(executor, event);
      if (!row || row === "deleted") return;
      const values = changes(row, event);
      if (!values) return;
      await templates.updateTemplate(executor, row.id, values);
      const reason = PAUSED_BY[values.status as string];
      if (reason) await campaigns.pauseCampaigns(executor, row.id, reason);
    },
  };
}
