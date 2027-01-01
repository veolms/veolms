/**
 * A campaign's template filled in for one person, and what still stops it
 * from being sent.
 */
import {
  WHATSAPP_COPY_CODE_KEY,
  whatsAppTrackedLinks,
  whatsAppVariables,
  type WhatsAppCampaignVariables,
  type WhatsAppTemplateDraft,
  type WhatsAppVariableValue,
} from "@veolms/contracts";
import {
  toSendComponents,
  type WhatsAppSendResult,
  type WhatsAppTemplate,
} from "@veolms/services";

import { sendOutcome, type OutgoingMessageRecord } from "../whatsapp/index.ts";
import { linkPlace } from "./campaign-links.ts";

/** A header file chosen for this campaign in place of the template's. */
export interface HeaderFile {
  kind: "image" | "video" | "document";
  url: string;
  fileName: string;
}

export interface CampaignTemplate {
  name: string;
  language: string;
  status: string;
  category: string;
  draft: WhatsAppTemplateDraft | null;
}

/** The message log's line for a send of a template. */
export const templateRecord = (
  template: CampaignTemplate,
  to: { phone_no: string; user_id: string | null },
  purpose: "campaign" | "campaign_test" | "chat",
  /** What it says, so the team's Chat can show it. */
  words: string,
) => ({
  phoneNo: to.phone_no,
  userId: to.user_id,
  kind:
    template.category === "utility"
      ? ("utility" as const)
      : ("marketing" as const),
  purpose,
  templateName: template.name,
  body: words,
});

export const messageRecord = (
  template: CampaignTemplate,
  to: { phone_no: string; user_id: string | null },
  purpose: "campaign" | "campaign_test",
  result: WhatsAppSendResult,
  words: string,
): OutgoingMessageRecord => ({
  ...templateRecord(template, to, purpose, words),
  ...sendOutcome(result),
});

const isMedia = (type: string) =>
  type === "image" || type === "video" || type === "document";

/** Why this campaign can't be sent with this template, or null. */
export function campaignProblem(
  template: CampaignTemplate,
  variables: WhatsAppCampaignVariables,
  headerFile: HeaderFile | null,
  now = new Date(),
  /** Off for one sent by itself: its tracked buttons open the home page. */
  needsLinks = true,
): string | null {
  const draft = template.draft;
  if (template.category === "authentication" || !draft) {
    return "This template can't be used for a campaign.";
  }
  if (template.status === "rejected") {
    return "Meta did not approve this template.";
  }
  if (template.status !== "approved") {
    return "The template is not active yet.";
  }
  const missing = whatsAppVariables(draft).find(
    (variable) => !variables.values[variable.key],
  );
  if (missing) return `Fill in {{${missing.name}}}.`;
  const loose = needsLinks
    ? whatsAppTrackedLinks(draft).find((link) => !variables.links?.[link.key])
    : undefined;
  if (loose) return `Choose where “${loose.text}” goes.`;
  // The template's own code is an example made for Meta's review.
  if (
    draft.buttons.some((button) => button.type === "copy_code") &&
    !variables.values[WHATSAPP_COPY_CODE_KEY]
  ) {
    return "Choose the offer code.";
  }
  if (isMedia(draft.header.type)) {
    if (variables.headerMediaId && headerFile?.kind !== draft.header.type) {
      return "Upload the header file again.";
    }
    if (!headerFile && !("mediaId" in draft.header && draft.header.mediaId)) {
      return "Upload a file for the header.";
    }
  }
  if (
    draft.cards.some(
      (card) => !("mediaId" in card.header && card.header.mediaId),
    )
  ) {
    return "This carousel's files were added in Meta. Duplicate it, upload them here and submit it again.";
  }
  if (draft.header.type === "location" && !variables.location) {
    return "Choose the location.";
  }
  if (draft.offer?.hasExpiration) {
    if (!variables.offerExpiresAt) return "Set when the offer ends.";
    if (new Date(variables.offerExpiresAt) <= now) {
      return "The offer's end time has passed.";
    }
  }
  return null;
}

/**
 * What a test says: the words typed for it, else the campaign's (`saved`),
 * else the template's own examples. An offer that ends, and has no time
 * left, is given a day.
 */
export function testVariables(
  draft: WhatsAppTemplateDraft,
  typed: Record<string, string>,
  saved: WhatsAppCampaignVariables = { values: {} },
  now = new Date(),
): WhatsAppCampaignVariables {
  const buttons = (key: string) => {
    const [, card, place] =
      /^(?:card\.(\d+)\.)?button\.(\d+)$/u.exec(key) ?? [];
    const list =
      card === undefined ? draft.buttons : draft.cards[Number(card)]?.buttons;
    return list?.[Number(place)];
  };
  const values: WhatsAppCampaignVariables["values"] = {};
  const set = (key: string, sample: string | undefined) => {
    const words = typed[key] ?? (saved.values[key] ? "" : sample?.trim());
    const value = words
      ? ({ source: "text", value: words } as const)
      : saved.values[key];
    if (value) values[key] = value;
  };
  for (const variable of whatsAppVariables(draft)) {
    const button = variable.part === "url" ? buttons(variable.key) : undefined;
    set(
      variable.key,
      button?.type === "url" ? button.sample : draft.samples[variable.key],
    );
  }
  const code = draft.buttons.find((button) => button.type === "copy_code");
  if (code) set(WHATSAPP_COPY_CODE_KEY, code.sample);
  const ends = saved.offerExpiresAt;
  return {
    ...saved,
    values,
    offerExpiresAt:
      draft.offer?.hasExpiration && !(ends && new Date(ends) > now)
        ? new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString()
        : ends,
  };
}

function fill(
  value: WhatsAppVariableValue,
  person: { name: string; academyName: string },
): string {
  const text =
    value.source === "text"
      ? value.value
      : value.source === "academy_name"
        ? person.academyName
        : value.source === "full_name"
          ? person.name.trim() || value.fallback
          : (person.name.trim().split(/\s+/u)[0] ?? "") || value.fallback;
  // Meta refuses a parameter with a new line, a tab or many spaces.
  return text.replace(/\s+/gu, " ").trim() || "-";
}

const filledValues = (
  variables: WhatsAppCampaignVariables,
  person: { name: string; academyName: string },
) =>
  Object.fromEntries(
    Object.entries(variables.values).map(([key, value]) => [
      key,
      fill(value, person),
    ]),
  );

/** A template's header, body and footer as this person reads them. */
export function templateWords(
  draft: WhatsAppTemplateDraft,
  variables: WhatsAppCampaignVariables,
  person: { name: string; academyName: string },
): string {
  const values = filledValues(variables, person);
  const written = (part: "header" | "body", text: string) =>
    text.replace(
      /\{\{\s*([^{}]*?)\s*\}\}/gu,
      (whole, name: string) => values[`${part}.${name}`] ?? whole,
    );
  return [
    draft.header.type === "text" ? written("header", draft.header.text) : "",
    written("body", draft.body),
    draft.footer,
  ]
    .filter((part) => part.trim())
    .join("\n\n");
}

export function campaignMessage(
  template: CampaignTemplate & { draft: WhatsAppTemplateDraft },
  variables: WhatsAppCampaignVariables,
  headerFile: HeaderFile | null,
  person: { name: string; academyName: string },
  /** The end of a tracked button's address, for this person. */
  linkToken: (place: number) => string,
): WhatsAppTemplate {
  const { draft } = template;
  const values = filledValues(variables, person);
  for (const link of whatsAppTrackedLinks(draft)) {
    values[link.key] = linkToken(linkPlace(link.key));
  }
  const own = "mediaId" in draft.header ? draft.header : null;
  return {
    name: template.name,
    language: template.language,
    components: toSendComponents(draft, {
      variables: values,
      headerLink: headerFile?.url ?? own?.url,
      headerFileName: headerFile?.fileName ?? own?.fileName,
      cardLinks: draft.cards.map((card) =>
        "url" in card.header ? card.header.url : undefined,
      ),
      location: variables.location,
      offerExpiresAt: variables.offerExpiresAt
        ? new Date(variables.offerExpiresAt)
        : undefined,
      copyCode: values[WHATSAPP_COPY_CODE_KEY],
    }),
  };
}
