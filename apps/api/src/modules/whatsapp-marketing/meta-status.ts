import type {
  WhatsAppTemplateQuality,
  WhatsAppTemplateStatus,
} from "@veolms/contracts";

const STATUSES: Record<string, WhatsAppTemplateStatus> = {
  APPROVED: "approved",
  REINSTATED: "approved",
  PENDING: "pending",
  PENDING_REVIEW: "pending",
  REJECTED: "rejected",
  PAUSED: "paused",
  DISABLED: "disabled",
  IN_APPEAL: "in_appeal",
  ARCHIVED: "archived",
  LOCKED: "locked",
  LIMIT_EXCEEDED: "limit_exceeded",
  PENDING_DELETION: "pending_deletion",
  DELETED: "pending_deletion",
};

/** Null for an event that is not a status of ours (e.g. "FLAGGED"). */
export const fromMetaStatus = (
  value: string | undefined,
): WhatsAppTemplateStatus | null =>
  STATUSES[value?.toUpperCase() ?? ""] ?? null;

export function fromMetaQuality(
  value: string | null | undefined,
): WhatsAppTemplateQuality {
  const quality = value?.toLowerCase();
  return quality === "green" || quality === "yellow" || quality === "red"
    ? quality
    : "unknown";
}

export const fromMetaReason = (value: string | null | undefined) =>
  value && value !== "NONE" ? value : null;
