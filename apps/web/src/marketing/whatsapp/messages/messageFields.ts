import {
  WHATSAPP_COPY_CODE_KEY,
  whatsAppLinkTargetSchema,
  whatsAppTrackedLinks,
  whatsAppVariables,
  type WhatsAppCampaignVariables,
  type WhatsAppLinkTarget,
  type WhatsAppTemplateDraft,
  type WhatsAppTrackedLink,
  type WhatsAppVariable,
  type WhatsAppVariableValue,
} from "@veolms/contracts";

import {
  defaultValue,
  isCourseNameVariable,
  isNameVariable,
  isNumberedVariable,
  plainName,
  takesOnlyWords,
} from "./variableNames.ts";

export type ValueSource = WhatsAppVariableValue["source"];

export interface LocationFields {
  latitude: string;
  longitude: string;
  name: string;
  address: string;
}

/** Where a tracked button goes, finished or not. */
export interface LinkFields {
  to: WhatsAppLinkTarget["to"];
  /** The course or live session. */
  itemId: string;
  checkout: boolean;
  url: string;
}

export const NEW_LINK: LinkFields = {
  to: "course",
  itemId: "",
  checkout: false,
  url: "",
};

const linkFieldsFrom = (target: WhatsAppLinkTarget): LinkFields =>
  target.to === "course"
    ? { ...NEW_LINK, itemId: target.courseId, checkout: target.checkout }
    : target.to === "workshop"
      ? { ...NEW_LINK, to: "workshop", itemId: target.workshopId }
      : { ...NEW_LINK, to: "address", url: target.url };

/** The target the API takes, or undefined while something is missing. */
export function linkTargetOf(
  link: LinkFields | undefined,
): WhatsAppLinkTarget | undefined {
  if (!link) return undefined;
  const target =
    link.to === "course"
      ? { to: link.to, courseId: link.itemId, checkout: link.checkout }
      : link.to === "workshop"
        ? { to: link.to, workshopId: link.itemId }
        : { to: link.to, url: link.url };
  return whatsAppLinkTargetSchema.safeParse(target).data;
}

/** What is typed for a message's template, finished or not. */
export interface MessageValues {
  values: Record<string, WhatsAppVariableValue>;
  /** By key, see `whatsAppTrackedLinks`. */
  links: Record<string, LinkFields>;
  offerExpiresAt: string;
  location: LocationFields;
  headerMediaId: string | undefined;
}

export function messageValuesFrom(
  variables: WhatsAppCampaignVariables,
): MessageValues {
  const location = variables.location;
  return {
    values: variables.values,
    links: Object.fromEntries(
      Object.entries(variables.links ?? {}).map(([key, target]) => [
        key,
        linkFieldsFrom(target),
      ]),
    ),
    offerExpiresAt: variables.offerExpiresAt ?? "",
    headerMediaId: variables.headerMediaId,
    location: {
      latitude: location ? String(location.latitude) : "",
      longitude: location ? String(location.longitude) : "",
      name: location?.name ?? "",
      address: location?.address ?? "",
    },
  };
}

export const isValueComplete = (value: WhatsAppVariableValue | undefined) =>
  !value
    ? false
    : value.source === "academy_name"
      ? true
      : value.source === "text"
        ? Boolean(value.value.trim())
        : Boolean(value.fallback.trim());

export function locationOf(
  fields: LocationFields,
): WhatsAppCampaignVariables["location"] {
  const latitude = Number(fields.latitude);
  const longitude = Number(fields.longitude);
  const ok =
    fields.latitude.trim() !== "" &&
    fields.longitude.trim() !== "" &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180 &&
    fields.name.trim() &&
    fields.address.trim();
  return ok
    ? { latitude, longitude, name: fields.name, address: fields.address }
    : undefined;
}

/** Only what the API accepts: unfinished rows are left for later. */
export function campaignVariablesOf(
  typed: MessageValues,
): WhatsAppCampaignVariables {
  return {
    values: Object.fromEntries(
      Object.entries(typed.values).filter(([, value]) =>
        isValueComplete(value),
      ),
    ),
    links: Object.fromEntries(
      Object.entries(typed.links).flatMap(([key, link]) => {
        const target = linkTargetOf(link);
        return target ? [[key, target]] : [];
      }),
    ),
    offerExpiresAt: typed.offerExpiresAt || undefined,
    location: locationOf(typed.location),
    headerMediaId: typed.headerMediaId,
  };
}

/** "Card 2 · " for a part of a card. */
function cardPrefix(key: string): string {
  const card = /^card\.(\d+)\./u.exec(key)?.[1];
  return card ? `Card ${Number(card) + 1} · ` : "";
}

export const linkTitle = (link: WhatsAppTrackedLink) =>
  `${cardPrefix(link.key)}“${link.text}” opens`;

export function variableTitle(variable: WhatsAppVariable): string {
  const { name, part, key } = variable;
  if (!isNumberedVariable(name)) return `${cardPrefix(key)}${plainName(name)}`;
  const place =
    part === "header"
      ? "Header"
      : part === "url"
        ? "Website button"
        : "Message";
  return `${cardPrefix(key)}${place} {{${name}}}`;
}

/** The template's own example of a variable. */
export function sampleOf(
  draft: WhatsAppTemplateDraft,
  variable: WhatsAppVariable,
): string {
  if (variable.part !== "url") return draft.samples[variable.key] ?? "";
  const [, card, place] =
    /^(?:card\.(\d+)\.)?button\.(\d+)$/u.exec(variable.key) ?? [];
  const buttons =
    card === undefined ? draft.buttons : draft.cards[Number(card)]?.buttons;
  const button = buttons?.[Number(place)];
  return button?.type === "url" ? (button.sample ?? "") : "";
}

/**
 * The typed values with every named variable started off. What was already
 * chosen stays, except a name where only words can go.
 */
export function withDefaults(
  draft: WhatsAppTemplateDraft,
  typed: MessageValues,
): MessageValues {
  const values = { ...typed.values };
  for (const { key, name } of whatsAppVariables(draft)) {
    const chosen = values[key];
    if (chosen && (chosen.source === "text" || !takesOnlyWords(name))) continue;
    const start = defaultValue(name);
    if (start) values[key] = start;
  }
  return { ...typed, values };
}

/**
 * A course picked for a button also names it, in boxes still empty or still
 * naming the course picked before (`previous`). A carousel card's button
 * leaves the other cards alone. An empty title is no course picked.
 */
export function withCourseName(
  draft: WhatsAppTemplateDraft,
  values: MessageValues["values"],
  /** The button's place, as in `whatsAppTrackedLinks`. */
  buttonKey: string,
  title: string,
  previous?: string,
): MessageValues["values"] {
  const cardOf = (key: string) => /^card\.\d+\./u.exec(key)?.[0];
  const filled = { ...values };
  for (const { key, name } of whatsAppVariables(draft)) {
    const card = cardOf(key);
    if (card && card !== cardOf(buttonKey)) continue;
    const value = filled[key];
    if (
      isCourseNameVariable(name) &&
      value?.source === "text" &&
      (!value.value.trim() || value.value === previous)
    ) {
      filled[key] = { source: "text", value: title };
    }
  }
  return filled;
}

export const hasCopyCode = (draft: WhatsAppTemplateDraft) =>
  draft.buttons.some((button) => button.type === "copy_code");

/** A code is sent on its own button, or used by a link to the payment. */
export const takesOfferCode = (
  draft: WhatsAppTemplateDraft,
  typed: MessageValues,
) =>
  hasCopyCode(draft) ||
  whatsAppTrackedLinks(draft).some(({ key }) => {
    const link = typed.links[key];
    return link?.to === "course" && link.checkout;
  });

export const needsOfferEnd = (draft: WhatsAppTemplateDraft) =>
  draft.kind === "limited_time_offer" && Boolean(draft.offer?.hasExpiration);

/** What still has to be filled before the message can go. */
export function messageProblems(
  draft: WhatsAppTemplateDraft,
  typed: MessageValues,
  now = Date.now(),
): string[] {
  const problems = whatsAppVariables(draft)
    .filter((variable) => !isValueComplete(typed.values[variable.key]))
    .map((variable) => `Fill in ${variableTitle(variable)}.`);
  for (const link of whatsAppTrackedLinks(draft)) {
    if (!linkTargetOf(typed.links[link.key])) {
      problems.push(`Choose what ${cardPrefix(link.key)}“${link.text}” opens.`);
    }
  }
  const code = typed.values[WHATSAPP_COPY_CODE_KEY];
  if (hasCopyCode(draft) && !isValueComplete(code)) {
    problems.push("Choose the offer code.");
  }
  if (
    needsOfferEnd(draft) &&
    !(new Date(typed.offerExpiresAt).getTime() > now)
  ) {
    problems.push("Choose when the offer ends, in the future.");
  }
  if (draft.header.type === "location" && !locationOf(typed.location)) {
    problems.push("Fill in the location.");
  }
  return problems;
}

/** Stands in for a person where a name is put in another variable. */
const EXAMPLE_PERSON = { first_name: "Rahul", full_name: "Rahul Sharma" };

/**
 * What the preview shows: what really goes there. An empty box is left as
 * its {{name}}.
 */
export function previewValues(
  draft: WhatsAppTemplateDraft,
  typed: MessageValues,
  academyName: string,
): Record<string, string> {
  const shown: Record<string, string> = {};
  for (const variable of whatsAppVariables(draft)) {
    const value = typed.values[variable.key];
    if (!value) continue;
    const words =
      value.source === "text"
        ? value.value
        : value.source === "academy_name"
          ? academyName
          : // The sample of another variable would hide the mistake.
            isNameVariable(variable.name)
            ? (draft.samples[variable.key] ?? "")
            : EXAMPLE_PERSON[value.source];
    if (words.trim()) shown[variable.key] = words;
  }
  return shown;
}

/**
 * What a test's boxes start with: the campaign's own words. A name, and
 * anything not filled in, is left to the template's sample.
 */
export function testStartValues(
  draft: WhatsAppTemplateDraft,
  typed: MessageValues,
  academyName: string,
): Record<string, string> {
  const start: Record<string, string> = {};
  for (const variable of whatsAppVariables(draft)) {
    const value = typed.values[variable.key];
    const words =
      value?.source === "text"
        ? value.value
        : value?.source === "academy_name"
          ? academyName
          : "";
    if (words.trim()) start[variable.key] = words;
  }
  return start;
}

/** The preview's template with the typed offer code in it. */
export function withOfferCode(
  draft: WhatsAppTemplateDraft,
  typed: MessageValues,
): WhatsAppTemplateDraft {
  const code = typed.values[WHATSAPP_COPY_CODE_KEY];
  if (code?.source !== "text" || !code.value) return draft;
  return {
    ...draft,
    buttons: draft.buttons.map((button) =>
      button.type === "copy_code" ? { ...button, sample: code.value } : button,
    ),
  };
}
