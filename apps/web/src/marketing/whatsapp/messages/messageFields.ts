import {
  WHATSAPP_COPY_CODE_KEY,
  whatsAppVariables,
  type WhatsAppCampaignVariables,
  type WhatsAppTemplateDraft,
  type WhatsAppVariable,
  type WhatsAppVariableValue,
} from "@veolms/contracts";

export type ValueSource = WhatsAppVariableValue["source"];

export interface LocationFields {
  latitude: string;
  longitude: string;
  name: string;
  address: string;
}

/** What is typed for a message's template, finished or not. */
export interface MessageValues {
  values: Record<string, WhatsAppVariableValue>;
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
    offerExpiresAt: typed.offerExpiresAt || undefined,
    location: locationOf(typed.location),
    headerMediaId: typed.headerMediaId,
  };
}

export function variableTitle(variable: WhatsAppVariable): string {
  const card = /^card\.(\d+)\./u.exec(variable.key)?.[1];
  const place =
    variable.part === "header"
      ? "Header"
      : variable.part === "url"
        ? "Website button"
        : "Message";
  return `${card ? `Card ${Number(card) + 1} · ` : ""}${place} {{${variable.name}}}`;
}

/** The obvious choice for a variable whose name says what it is. */
export function suggestedValue(
  variable: WhatsAppVariable,
): WhatsAppVariableValue | undefined {
  if (variable.name === "first_name") {
    return { source: "first_name", fallback: "there" };
  }
  if (variable.name === "full_name") {
    return { source: "full_name", fallback: "there" };
  }
  return variable.name === "academy_name"
    ? { source: "academy_name" }
    : undefined;
}

export const hasCopyCode = (draft: WhatsAppTemplateDraft) =>
  draft.buttons.some((button) => button.type === "copy_code");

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

/** What the preview shows: the words typed, or an example of a name. */
export function previewValues(
  draft: WhatsAppTemplateDraft,
  typed: MessageValues,
  academyName: string,
): Record<string, string> {
  const shown: Record<string, string> = {};
  for (const variable of whatsAppVariables(draft)) {
    const value = typed.values[variable.key];
    if (!value) continue;
    shown[variable.key] =
      value.source === "text"
        ? value.value
        : value.source === "academy_name"
          ? academyName
          : (draft.samples[variable.key] ?? "");
  }
  return shown;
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
