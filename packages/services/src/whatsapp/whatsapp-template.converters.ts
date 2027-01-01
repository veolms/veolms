/**
 * Between our template draft (contracts) and Meta's two shapes: the
 * components a template is created from, and the values a send carries.
 * Pure: nothing here talks to Meta.
 */
import {
  whatsAppTemplateDraftSchema,
  whatsAppVariableNames,
  type WhatsAppButton,
  type WhatsAppHeader,
  type WhatsAppTemplateDraft,
} from "@veolms/contracts";

import type {
  WhatsAppTemplateComponent,
  WhatsAppTemplateParameter,
} from "./whatsapp.client.ts";

type MetaObject = Record<string, unknown>;

/** The payload a tap on a "stop promotions" quick reply sends back. */
export const WHATSAPP_OPT_OUT_PAYLOAD = "veolms:stop_promotions";

/** The handles of the uploaded example files. */
export interface WhatsAppHeaderHandles {
  header?: string | undefined;
  cards?: (string | undefined)[] | undefined;
}

export interface WhatsAppMetaTemplateBody {
  name: string;
  language: string;
  category: string;
  parameter_format: "POSITIONAL" | "NAMED";
  components: MetaObject[];
  message_send_ttl_seconds?: number | undefined;
}

const MINUTES_A_DAY = 24 * 60;

const byNumber = (a: string, b: string) => Number(a) - Number(b);

/** A text's variables once each: by number when positional. */
function orderedNames(draft: WhatsAppTemplateDraft, value: string): string[] {
  const names = [...new Set(whatsAppVariableNames(value))];
  return draft.parameterFormat === "positional" ? names.sort(byNumber) : names;
}

function textExample(
  draft: WhatsAppTemplateDraft,
  value: string,
  keyPrefix: string,
  part: "header" | "body",
): MetaObject {
  const names = orderedNames(draft, value);
  if (names.length === 0) return {};
  const sample = (name: string) => draft.samples[`${keyPrefix}.${name}`] ?? "";
  if (draft.parameterFormat === "named") {
    return {
      example: {
        [`${part}_text_named_params`]: names.map((name) => ({
          param_name: name,
          example: sample(name),
        })),
      },
    };
  }
  const samples = names.map(sample);
  return {
    example: { [`${part}_text`]: part === "body" ? [samples] : samples },
  };
}

function headerComponent(
  draft: WhatsAppTemplateDraft,
  header: WhatsAppHeader,
  handle: string | undefined,
): MetaObject | null {
  switch (header.type) {
    case "none":
      return null;
    case "text":
      return {
        type: "HEADER",
        format: "TEXT",
        text: header.text,
        ...textExample(draft, header.text, "header", "header"),
      };
    case "location":
      return { type: "HEADER", format: "LOCATION" };
    default:
      return {
        type: "HEADER",
        format: header.type.toUpperCase(),
        ...(handle ? { example: { header_handle: [handle] } } : {}),
      };
  }
}

const withSuffix = (url: string, suffix: string) =>
  url.replace(/\{\{[^{}]*\}\}/u, () => suffix);

function metaButton(button: WhatsAppButton): MetaObject {
  switch (button.type) {
    case "quick_reply":
      return { type: "QUICK_REPLY", text: button.text };
    case "url":
      return {
        type: "URL",
        text: button.text,
        url: button.url,
        ...(whatsAppVariableNames(button.url).length
          ? { example: [withSuffix(button.url, button.sample ?? "")] }
          : {}),
      };
    case "phone":
      return {
        type: "PHONE_NUMBER",
        text: button.text,
        phone_number: button.phoneNumber,
      };
    case "whatsapp_call":
      return {
        type: "VOICE_CALL",
        text: button.text,
        ...(button.activeDays
          ? { ttl_minutes: button.activeDays * MINUTES_A_DAY }
          : {}),
      };
    case "copy_code":
      return { type: "COPY_CODE", example: button.sample };
  }
}

function bodyComponent(
  draft: WhatsAppTemplateDraft,
  body: string,
  keyPrefix: string,
): MetaObject {
  return {
    type: "BODY",
    text: body,
    ...textExample(draft, body, keyPrefix, "body"),
  };
}

const buttonsComponent = (buttons: readonly WhatsAppButton[]) =>
  buttons.length ? [{ type: "BUTTONS", buttons: buttons.map(metaButton) }] : [];

function authenticationComponents(draft: WhatsAppTemplateDraft): MetaObject[] {
  const auth = draft.authentication;
  return [
    {
      type: "BODY",
      add_security_recommendation: auth?.securityRecommendation ?? false,
    },
    ...(auth?.codeExpirationMinutes
      ? [
          {
            type: "FOOTER",
            code_expiration_minutes: auth.codeExpirationMinutes,
          },
        ]
      : []),
    {
      type: "BUTTONS",
      buttons: [
        { type: "OTP", otp_type: "COPY_CODE", text: auth?.buttonText ?? "" },
      ],
    },
  ];
}

function messageComponents(
  draft: WhatsAppTemplateDraft,
  handles: WhatsAppHeaderHandles,
): MetaObject[] {
  const components: MetaObject[] = [];
  const header = headerComponent(draft, draft.header, handles.header);
  if (header) components.push(header);
  if (draft.kind === "limited_time_offer" && draft.offer) {
    components.push({
      type: "LIMITED_TIME_OFFER",
      limited_time_offer: {
        text: draft.offer.text,
        has_expiration: draft.offer.hasExpiration,
      },
    });
  }
  components.push(bodyComponent(draft, draft.body, "body"));
  if (draft.footer.trim()) {
    components.push({ type: "FOOTER", text: draft.footer });
  }
  if (draft.kind !== "carousel") {
    components.push(...buttonsComponent(draft.buttons));
    return components;
  }
  components.push({
    type: "CAROUSEL",
    cards: draft.cards.map((card, index) => {
      const cardHeader = headerComponent(
        draft,
        card.header,
        handles.cards?.[index],
      );
      return {
        components: [
          ...(cardHeader ? [cardHeader] : []),
          ...(card.body.trim()
            ? [bodyComponent(draft, card.body, `card.${index}.body`)]
            : []),
          ...buttonsComponent(card.buttons),
        ],
      };
    }),
  });
  return components;
}

/** A checked draft as the body Meta creates a template from. */
export function toMetaTemplate(
  draft: WhatsAppTemplateDraft,
  handles: WhatsAppHeaderHandles = {},
): WhatsAppMetaTemplateBody {
  return {
    name: draft.name,
    language: draft.language,
    category: draft.category.toUpperCase(),
    parameter_format:
      draft.parameterFormat === "named" ? "NAMED" : "POSITIONAL",
    components:
      draft.category === "authentication"
        ? authenticationComponents(draft)
        : messageComponents(draft, handles),
    ...(draft.validitySeconds === null
      ? {}
      : { message_send_ttl_seconds: draft.validitySeconds }),
  };
}

// --- Meta → draft ---

const isObject = (value: unknown): value is MetaObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const objects = (value: unknown): MetaObject[] =>
  Array.isArray(value) ? value.filter(isObject) : [];
const str = (value: unknown): string =>
  typeof value === "string" ? value : "";
/** Meta writes some examples as a string and some as a list of one. */
const firstString = (value: unknown): string =>
  Array.isArray(value) ? str(value[0]) : str(value);

/** Thrown inside the reader for a part our editor does not have. */
class Unsupported extends Error {}

function readSamples(
  component: MetaObject,
  part: "header" | "body",
  keyPrefix: string,
  samples: Record<string, string>,
) {
  const example = isObject(component.example) ? component.example : {};
  for (const named of objects(example[`${part}_text_named_params`])) {
    samples[`${keyPrefix}.${str(named.param_name)}`] = str(named.example);
  }
  const raw = example[`${part}_text`];
  const list: unknown = part === "body" && Array.isArray(raw) ? raw[0] : raw;
  if (Array.isArray(list)) {
    list.forEach((value, index) => {
      samples[`${keyPrefix}.${index + 1}`] = str(value);
    });
  }
}

function readHeader(
  component: MetaObject,
  keyPrefix: string,
  samples: Record<string, string>,
): WhatsAppHeader {
  const format = str(component.format);
  if (format === "TEXT") {
    readSamples(component, "header", keyPrefix, samples);
    return { type: "text", text: str(component.text) };
  }
  if (format === "LOCATION") return { type: "location" };
  if (format === "IMAGE" || format === "VIDEO" || format === "DOCUMENT") {
    const example = isObject(component.example) ? component.example : {};
    const handle = firstString(example.header_handle);
    return {
      type: format.toLowerCase() as "image" | "video" | "document",
      mediaId: "",
      // Meta lists the example as an address; a handle is not one.
      url: handle.startsWith("http") ? handle : "",
      contentType: "",
      fileName: "",
    };
  }
  throw new Unsupported();
}

function readButton(button: MetaObject): WhatsAppButton {
  const text = str(button.text);
  switch (str(button.type)) {
    case "QUICK_REPLY":
      return {
        type: "quick_reply",
        text,
        ...(text.trim().toLowerCase() === "stop promotions"
          ? { optOut: true }
          : {}),
      };
    case "URL": {
      const url = str(button.url);
      const example = firstString(button.example);
      const prefix = url.split("{{")[0]!;
      return {
        type: "url",
        text,
        url,
        ...(example
          ? {
              sample: example.startsWith(prefix)
                ? example.slice(prefix.length)
                : example,
            }
          : {}),
      };
    }
    case "PHONE_NUMBER": {
      const phone = str(button.phone_number).replace(/\s/gu, "");
      return {
        type: "phone",
        text,
        phoneNumber: phone && !phone.startsWith("+") ? `+${phone}` : phone,
      };
    }
    case "VOICE_CALL": {
      const days = Number(button.ttl_minutes) / MINUTES_A_DAY;
      return {
        type: "whatsapp_call",
        text,
        ...(Number.isInteger(days) && days > 0 ? { activeDays: days } : {}),
      };
    }
    case "COPY_CODE":
      return { type: "copy_code", sample: firstString(button.example) };
    default:
      throw new Unsupported();
  }
}

function readAuthentication(components: MetaObject[]) {
  const auth = {
    securityRecommendation: false,
    codeExpirationMinutes: null as number | null,
    buttonText: "",
  };
  for (const component of components) {
    if (component.type === "BODY") {
      auth.securityRecommendation = Boolean(
        component.add_security_recommendation,
      );
    } else if (component.type === "FOOTER") {
      auth.codeExpirationMinutes =
        typeof component.code_expiration_minutes === "number"
          ? component.code_expiration_minutes
          : null;
    } else if (component.type === "BUTTONS") {
      const [button, ...more] = objects(component.buttons);
      const otp = str(button?.otp_type) || "COPY_CODE";
      if (more.length || otp !== "COPY_CODE") throw new Unsupported();
      auth.buttonText = str(button?.text);
    } else {
      throw new Unsupported();
    }
  }
  return auth;
}

function readCard(
  card: MetaObject,
  index: number,
  samples: Record<string, string>,
) {
  let header: WhatsAppHeader = { type: "none" };
  let body = "";
  let buttons: WhatsAppButton[] = [];
  for (const part of objects(card.components)) {
    if (part.type === "HEADER") {
      header = readHeader(part, `card.${index}.header`, samples);
    } else if (part.type === "BODY") {
      body = str(part.text);
      readSamples(part, "body", `card.${index}.body`, samples);
    } else if (part.type === "BUTTONS") {
      buttons = objects(part.buttons).map(readButton);
    } else {
      throw new Unsupported();
    }
  }
  return { header, body, buttons };
}

function readMessage(
  components: MetaObject[],
  result: WhatsAppTemplateDraft,
): void {
  for (const component of components) {
    switch (component.type) {
      case "HEADER":
        result.header = readHeader(component, "header", result.samples);
        break;
      case "BODY":
        result.body = str(component.text);
        readSamples(component, "body", "body", result.samples);
        break;
      case "FOOTER":
        result.footer = str(component.text);
        break;
      case "BUTTONS":
        result.buttons = objects(component.buttons).map(readButton);
        break;
      case "LIMITED_TIME_OFFER": {
        const offer = isObject(component.limited_time_offer)
          ? component.limited_time_offer
          : {};
        result.kind = "limited_time_offer";
        result.offer = {
          text: str(offer.text),
          hasExpiration: Boolean(offer.has_expiration),
        };
        break;
      }
      case "CAROUSEL":
        result.kind = "carousel";
        result.cards = objects(component.cards).map((card, index) =>
          readCard(card, index, result.samples),
        );
        break;
      default:
        throw new Unsupported();
    }
  }
}

/**
 * A listed template as our draft, or null when it has a part our editor does
 * not (a catalogue, a Flow, a product card...): it is then view only.
 */
export function fromMetaTemplate(template: {
  name: string;
  language: string;
  category: string;
  components: unknown;
  parameter_format?: string | undefined;
  message_send_ttl_seconds?: number | undefined;
}): WhatsAppTemplateDraft | null {
  const category = template.category.toLowerCase();
  const parsed = whatsAppTemplateDraftSchema.safeParse({
    name: template.name,
    language: template.language,
    category,
    parameterFormat:
      template.parameter_format?.toUpperCase() === "NAMED"
        ? "named"
        : "positional",
    validitySeconds:
      category === "marketing"
        ? null
        : (template.message_send_ttl_seconds ?? null),
  });
  if (!parsed.success) return null;
  const result = parsed.data;
  const components = objects(template.components);
  try {
    if (category === "authentication") {
      result.kind = "one_time_passcode";
      result.authentication = readAuthentication(components);
    } else {
      readMessage(components, result);
    }
  } catch (error) {
    if (error instanceof Unsupported) return null;
    throw error;
  }
  return result;
}

// --- Draft + a person's values → a send ---

export interface WhatsAppSendValues {
  /** By variable key (see `whatsAppVariables`). */
  variables: Record<string, string>;
  /** A link to the header's file, and one for each card's. */
  headerLink?: string | undefined;
  headerFileName?: string | undefined;
  cardLinks?: (string | undefined)[] | undefined;
  location?:
    | { latitude: number; longitude: number; name: string; address: string }
    | undefined;
  offerExpiresAt?: Date | undefined;
  /** The offer code; the template's example when not given. */
  copyCode?: string | undefined;
}

function textParameters(
  draft: WhatsAppTemplateDraft,
  value: string,
  keyPrefix: string,
  values: WhatsAppSendValues,
): WhatsAppTemplateParameter[] {
  return orderedNames(draft, value).map((name) => ({
    type: "text",
    text: values.variables[`${keyPrefix}.${name}`] ?? "",
    ...(draft.parameterFormat === "named" ? { parameter_name: name } : {}),
  }));
}

function headerParameters(
  draft: WhatsAppTemplateDraft,
  header: WhatsAppHeader,
  link: string | undefined,
  values: WhatsAppSendValues,
): WhatsAppTemplateParameter[] {
  switch (header.type) {
    case "none":
      return [];
    case "text":
      return textParameters(draft, header.text, "header", values);
    case "location":
      return values.location
        ? [{ type: "location", location: values.location }]
        : [];
    case "image":
      return [{ type: "image", image: { link: link ?? "" } }];
    case "video":
      return [{ type: "video", video: { link: link ?? "" } }];
    case "document":
      return [
        {
          type: "document",
          document: {
            link: link ?? "",
            ...(values.headerFileName
              ? { filename: values.headerFileName }
              : {}),
          },
        },
      ];
  }
}

function textComponents(
  type: "header" | "body",
  parameters: WhatsAppTemplateParameter[],
): WhatsAppTemplateComponent[] {
  return parameters.length ? [{ type, parameters }] : [];
}

function buttonComponents(
  buttons: readonly WhatsAppButton[],
  keyPrefix: string,
  values: WhatsAppSendValues,
): WhatsAppTemplateComponent[] {
  const components: WhatsAppTemplateComponent[] = [];
  buttons.forEach((button, index) => {
    const at = { type: "button" as const, index: String(index) };
    if (button.type === "url" && whatsAppVariableNames(button.url).length) {
      components.push({
        ...at,
        sub_type: "url",
        parameters: [
          {
            type: "text",
            text: encodeURIComponent(
              values.variables[`${keyPrefix}button.${index}`] ?? "",
            ),
          },
        ],
      });
    } else if (button.type === "quick_reply" && button.optOut) {
      components.push({
        ...at,
        sub_type: "quick_reply",
        parameters: [{ type: "payload", payload: WHATSAPP_OPT_OUT_PAYLOAD }],
      });
    } else if (button.type === "copy_code") {
      components.push({
        ...at,
        sub_type: "copy_code",
        parameters: [
          {
            type: "coupon_code",
            coupon_code: values.copyCode ?? button.sample,
          },
        ],
      });
    }
  });
  return components;
}

/** What a send of this template carries for one person. */
export function toSendComponents(
  draft: WhatsAppTemplateDraft,
  values: WhatsAppSendValues,
): WhatsAppTemplateComponent[] {
  if (draft.category === "authentication") return [];
  const components: WhatsAppTemplateComponent[] = [
    ...textComponents(
      "header",
      headerParameters(draft, draft.header, values.headerLink, values),
    ),
    ...textComponents(
      "body",
      textParameters(draft, draft.body, "body", values),
    ),
  ];
  if (draft.offer?.hasExpiration && values.offerExpiresAt) {
    components.push({
      type: "limited_time_offer",
      parameters: [
        {
          type: "limited_time_offer",
          limited_time_offer: {
            expiration_time_ms: values.offerExpiresAt.getTime(),
          },
        },
      ],
    });
  }
  components.push(...buttonComponents(draft.buttons, "", values));
  if (draft.kind === "carousel") {
    components.push({
      type: "carousel",
      parameters: [],
      cards: draft.cards.map((card, index) => ({
        card_index: index,
        components: [
          ...textComponents(
            "header",
            headerParameters(
              draft,
              card.header,
              values.cardLinks?.[index],
              values,
            ),
          ),
          ...textComponents(
            "body",
            textParameters(draft, card.body, `card.${index}.body`, values),
          ),
          ...buttonComponents(card.buttons, `card.${index}.`, values),
        ],
      })),
    });
  }
  return components;
}
