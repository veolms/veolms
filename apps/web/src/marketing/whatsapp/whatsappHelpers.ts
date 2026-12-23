import {
  WHATSAPP_LANGUAGES,
  type WhatsAppCampaignStatus,
  type WhatsAppTemplateCategory,
  type WhatsAppTemplateKind,
  type WhatsAppTemplateQuality,
  type WhatsAppTemplateStatus,
  type WhatsAppTemplateSummary,
} from "@veolms/contracts";

import type { ChipTone } from "../marketingUi";

export const WHATSAPP_PATH = "/marketing/whatsapp";
export const WHATSAPP_TEMPLATES_PATH = "/marketing/whatsapp/templates";
export const WHATSAPP_NEW_TEMPLATE_PATH = `${WHATSAPP_TEMPLATES_PATH}/new`;

/** `deleted` opens the record kept of a deleted one. */
export const whatsAppTemplatePath = (id: string, deleted = false) =>
  `${WHATSAPP_TEMPLATES_PATH}/${encodeURIComponent(id)}${deleted ? "?deleted=1" : ""}`;
export const whatsAppTemplateEditPath = (id: string) =>
  `${whatsAppTemplatePath(id)}?edit=1`;
export const whatsAppMessagePath = (id: string) =>
  `${WHATSAPP_PATH}/messages/${encodeURIComponent(id)}`;

export type WhatsAppView =
  | { kind: "messages" }
  | { kind: "leads" }
  | { kind: "message"; id: string }
  | { kind: "templates" }
  | { kind: "new-template" }
  | { kind: "template"; id: string };

export function whatsAppViewOf(pathname: string): WhatsAppView {
  const [, , , section, id] = pathname.split("/");
  if (section === "templates") {
    if (!id) return { kind: "templates" };
    if (id === "new") return { kind: "new-template" };
    return { kind: "template", id: decodeURIComponent(id) };
  }
  if (section === "leads") return { kind: "leads" };
  if (section === "messages" && id) {
    return { kind: "message", id: decodeURIComponent(id) };
  }
  return { kind: "messages" };
}

export const CATEGORY_LABELS: Record<WhatsAppTemplateCategory, string> = {
  marketing: "Marketing",
  utility: "Utility",
  authentication: "Authentication",
};

export const KIND_LABELS: Record<WhatsAppTemplateKind, string> = {
  standard: "Default",
  limited_time_offer: "Limited-time offer",
  carousel: "Carousel",
  one_time_passcode: "One-time passcode",
};

const languageNames = new Map(
  WHATSAPP_LANGUAGES.map((item) => [item.code, item.name]),
);
export const languageName = (code: string) => languageNames.get(code) ?? code;

export const LANGUAGE_OPTIONS = WHATSAPP_LANGUAGES.map(
  (item) => [item.code, item.name] as const,
);

export const TEMPLATE_STATUS_WORDS: Record<WhatsAppTemplateStatus, string> = {
  draft: "Draft",
  pending: "In review",
  approved: "Active",
  rejected: "Rejected",
  paused: "Paused",
  disabled: "Disabled",
  in_appeal: "In appeal",
  archived: "Archived",
  locked: "Locked",
  limit_exceeded: "Limit exceeded",
  pending_deletion: "Being deleted",
};

const QUALITY_WORDS: Record<WhatsAppTemplateQuality, string> = {
  unknown: "Quality pending",
  green: "High quality",
  yellow: "Medium quality",
  red: "Low quality",
};

/** What the status filter offers: Meta's, and the ones deleted from here. */
export const TEMPLATE_FILTER_WORDS = {
  ...TEMPLATE_STATUS_WORDS,
  deleted: "Deleted",
};

/** The status as Meta writes it, with the quality of an active template. */
export function templateStatusLabel(
  status: WhatsAppTemplateStatus,
  quality: WhatsAppTemplateQuality,
): string {
  return status === "approved"
    ? `Active – ${QUALITY_WORDS[quality]}`
    : TEMPLATE_STATUS_WORDS[status];
}

/** What Meta means by the reasons it gives, and what to do about them. */
const REJECTIONS: Record<string, string> = {
  ABUSIVE_CONTENT: "It reads as threatening or insulting. Reword the message.",
  CATEGORY_NOT_AVAILABLE: "This category can’t be used here. Choose another.",
  INCORRECT_CATEGORY:
    "The message doesn’t fit its category. Choose another category or reword it.",
  INVALID_FORMAT:
    "Something is written in a way Meta doesn’t accept. Check the variables, links and buttons.",
  PROMOTIONAL:
    "It promotes something, so it belongs in the Marketing category.",
  SCAM: "Meta thinks it could mislead people. Make clear who it is from and what it is for.",
  TAG_CONTENT_MISMATCH:
    "The words don’t match the language or category chosen.",
};

/** Meta’s reason in plain words, or as Meta wrote it if we don’t know it. */
export const rejectionText = (reason: string) =>
  `Meta rejected this template. ${REJECTIONS[reason] ?? reason}`.trim();

/** Meta takes changes only in these statuses, never while it is checking. */
const CHANGEABLE: readonly WhatsAppTemplateStatus[] = [
  "draft",
  "approved",
  "rejected",
  "paused",
];

export const canEditTemplate = (template: WhatsAppTemplateSummary) =>
  template.editable &&
  !template.locked &&
  !template.deletedAt &&
  CHANGEABLE.includes(template.status);

export function templateStatusTone(
  status: WhatsAppTemplateStatus,
  quality: WhatsAppTemplateQuality,
): ChipTone {
  if (status === "approved") {
    if (quality === "red") return "red";
    return quality === "yellow" ? "amber" : "green";
  }
  if (status === "pending" || status === "paused" || status === "in_appeal") {
    return "amber";
  }
  if (status === "rejected" || status === "disabled") return "red";
  return "plain";
}

export const CAMPAIGN_STATUS_WORDS: Record<WhatsAppCampaignStatus, string> = {
  draft: "Draft",
  scheduled: "Scheduled",
  sending: "Sending",
  paused: "Paused",
  sent: "Sent",
  cancelled: "Cancelled",
};

export const CAMPAIGN_STATUS_TONES: Record<WhatsAppCampaignStatus, ChipTone> = {
  draft: "plain",
  scheduled: "accent",
  sending: "accent",
  paused: "amber",
  sent: "green",
  cancelled: "red",
};

export const formatCount = (value: number) => value.toLocaleString("en-IN");

export function formatWhen(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === new Date().getFullYear()
      ? {}
      : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
}
