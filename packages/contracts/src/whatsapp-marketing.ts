import { z } from "zod";

import { marketingSalesSchema } from "./marketing-overview.ts";
import {
  marketingAudiencePeopleShape,
  marketingAudiencePreviewShape,
} from "./marketing-people.ts";
import { MARKETING_DESCRIPTION_MAX } from "./marketing.ts";

/**
 * WhatsApp marketing (MARKETING_PLAN.md §3 and §4): message templates that
 * Meta approves, written in our own shape, and campaigns that send them.
 * The limits and `whatsAppTemplateProblems` are used by the web while the
 * creator types and again by the API.
 */

export const WHATSAPP_TEMPLATE_CATEGORIES = [
  "marketing",
  "utility",
  "authentication",
] as const;
export type WhatsAppTemplateCategory =
  (typeof WHATSAPP_TEMPLATE_CATEGORIES)[number];

export const WHATSAPP_TEMPLATE_KINDS = [
  "standard",
  "limited_time_offer",
  "carousel",
  "one_time_passcode",
] as const;
export type WhatsAppTemplateKind = (typeof WHATSAPP_TEMPLATE_KINDS)[number];

export const WHATSAPP_PARAMETER_FORMATS = ["positional", "named"] as const;
export type WhatsAppParameterFormat =
  (typeof WHATSAPP_PARAMETER_FORMATS)[number];

export const WHATSAPP_TEMPLATE_STATUSES = [
  "draft",
  "pending",
  "approved",
  "rejected",
  "paused",
  "disabled",
  "in_appeal",
  "archived",
  "locked",
  "limit_exceeded",
  "pending_deletion",
] as const;
export type WhatsAppTemplateStatus =
  (typeof WHATSAPP_TEMPLATE_STATUSES)[number];

export const WHATSAPP_TEMPLATE_QUALITIES = [
  "unknown",
  "green",
  "yellow",
  "red",
] as const;
export type WhatsAppTemplateQuality =
  (typeof WHATSAPP_TEMPLATE_QUALITIES)[number];

export const WHATSAPP_TEMPLATE_LIMITS = {
  name: 512,
  headerText: 60,
  body: 1024,
  offerBody: 600,
  footer: 60,
  buttons: 10,
  urlButtons: 2,
  phoneButtons: 1,
  whatsappCallButtons: 1,
  callActiveDaysMin: 1,
  callActiveDaysMax: 30,
  copyCodeButtons: 1,
  buttonText: 40,
  cardButtonText: 25,
  buttonUrl: 2000,
  phoneNumber: 20,
  couponCode: 20,
  offerCouponCode: 15,
  offerText: 16,
  cardsMin: 2,
  cardsMax: 10,
  cardBody: 160,
  cardButtonsMin: 1,
  cardButtonsMax: 2,
  authenticationButtonText: 25,
  codeExpirationMinutesMin: 1,
  codeExpirationMinutesMax: 90,
  utilityValiditySecondsMin: 30,
  utilityValiditySecondsMax: 43_200,
  authenticationValiditySecondsMin: 30,
  authenticationValiditySecondsMax: 900,
  /** Edits Meta allows for an approved template. */
  editsPer24Hours: 1,
  editsPer30Days: 10,
  /** Header files. */
  imageBytes: 5 * 1024 * 1024,
  videoBytes: 16 * 1024 * 1024,
  documentBytes: 100 * 1024 * 1024,
} as const;

/** Meta's template languages. */
export const WHATSAPP_LANGUAGES = [
  ["af", "Afrikaans"],
  ["sq", "Albanian"],
  ["ar", "Arabic"],
  ["az", "Azerbaijani"],
  ["bn", "Bengali"],
  ["bn_IN", "Bengali (India)"],
  ["bg", "Bulgarian"],
  ["ca", "Catalan"],
  ["zh_CN", "Chinese (China)"],
  ["zh_HK", "Chinese (Hong Kong)"],
  ["zh_TW", "Chinese (Taiwan)"],
  ["hr", "Croatian"],
  ["cs", "Czech"],
  ["da", "Danish"],
  ["nl", "Dutch"],
  ["en", "English"],
  ["en_GB", "English (UK)"],
  ["en_US", "English (US)"],
  ["en_IN", "English (India)"],
  ["et", "Estonian"],
  ["fil", "Filipino"],
  ["fi", "Finnish"],
  ["fr", "French"],
  ["ka", "Georgian"],
  ["de", "German"],
  ["el", "Greek"],
  ["gu", "Gujarati"],
  ["ha", "Hausa"],
  ["he", "Hebrew"],
  ["hi", "Hindi"],
  ["hu", "Hungarian"],
  ["id", "Indonesian"],
  ["ga", "Irish"],
  ["it", "Italian"],
  ["ja", "Japanese"],
  ["kn", "Kannada"],
  ["kk", "Kazakh"],
  ["rw_RW", "Kinyarwanda"],
  ["ko", "Korean"],
  ["ky_KG", "Kyrgyz"],
  ["lo", "Lao"],
  ["lv", "Latvian"],
  ["lt", "Lithuanian"],
  ["mk", "Macedonian"],
  ["ms", "Malay"],
  ["ml", "Malayalam"],
  ["mr", "Marathi"],
  ["nb", "Norwegian"],
  ["fa", "Persian"],
  ["pl", "Polish"],
  ["pt_BR", "Portuguese (Brazil)"],
  ["pt_PT", "Portuguese (Portugal)"],
  ["pa", "Punjabi"],
  ["ro", "Romanian"],
  ["ru", "Russian"],
  ["sr", "Serbian"],
  ["sk", "Slovak"],
  ["sl", "Slovenian"],
  ["es", "Spanish"],
  ["es_AR", "Spanish (Argentina)"],
  ["es_ES", "Spanish (Spain)"],
  ["es_MX", "Spanish (Mexico)"],
  ["sw", "Swahili"],
  ["sv", "Swedish"],
  ["ta", "Tamil"],
  ["te", "Telugu"],
  ["th", "Thai"],
  ["tr", "Turkish"],
  ["uk", "Ukrainian"],
  ["ur", "Urdu"],
  ["uz", "Uzbek"],
  ["vi", "Vietnamese"],
  ["zu", "Zulu"],
].map(([code, name]) => ({ code: code!, name: name! }));

const languageCodes = new Set(WHATSAPP_LANGUAGES.map((item) => item.code));

// --- The draft ---

/*
 * The schemas only bound the size of a draft, so an unfinished one can be
 * saved; whether Meta would take it is `whatsAppTemplateProblems`.
 */
const text = (max: number) => z.string().max(max);
const looseText = text(4096);

const mediaHeaderShape = {
  /** The uploaded file; "" when the template was made in Meta. */
  mediaId: text(64),
  url: text(4096),
  contentType: text(100),
  fileName: text(255),
};

export const whatsAppHeaderSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({ type: z.literal("text"), text: looseText }),
  z.object({ type: z.literal("image"), ...mediaHeaderShape }),
  z.object({ type: z.literal("video"), ...mediaHeaderShape }),
  z.object({ type: z.literal("document"), ...mediaHeaderShape }),
  z.object({ type: z.literal("location") }),
]);
export type WhatsAppHeader = z.infer<typeof whatsAppHeaderSchema>;

export const whatsAppButtonSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("quick_reply"),
    text: looseText,
    /** A tap stops promotions to that person. */
    optOut: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("url"),
    text: looseText,
    url: looseText,
    /** An example of the variable's value. */
    sample: looseText.optional(),
    /**
     * Where it goes is chosen for each message, and clicks are counted. The
     * server writes the address: our own page that sends the person on.
     */
    tracked: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("phone"),
    text: looseText,
    phoneNumber: text(64),
  }),
  z.object({
    type: z.literal("whatsapp_call"),
    text: looseText,
    /** How long the button works after the message; Meta's 7 days if unset. */
    activeDays: z
      .number()
      .int()
      .min(WHATSAPP_TEMPLATE_LIMITS.callActiveDaysMin)
      .max(WHATSAPP_TEMPLATE_LIMITS.callActiveDaysMax)
      .optional(),
  }),
  /** The offer code button; `sample` is an example code. */
  z.object({ type: z.literal("copy_code"), sample: text(128) }),
]);
export type WhatsAppButton = z.infer<typeof whatsAppButtonSchema>;
export type WhatsAppButtonType = WhatsAppButton["type"];

export const whatsAppCardSchema = z.object({
  header: whatsAppHeaderSchema,
  body: looseText.default(""),
  buttons: z.array(whatsAppButtonSchema).max(10).default([]),
});
export type WhatsAppCard = z.infer<typeof whatsAppCardSchema>;

export const whatsAppTemplateDraftSchema = z.object({
  /** "" while the editor has no name yet; a submit needs one. */
  name: z.string().trim().max(WHATSAPP_TEMPLATE_LIMITS.name),
  language: z.string().min(2).max(10),
  category: z.enum(WHATSAPP_TEMPLATE_CATEGORIES),
  kind: z.enum(WHATSAPP_TEMPLATE_KINDS).default("standard"),
  parameterFormat: z.enum(WHATSAPP_PARAMETER_FORMATS).default("positional"),
  header: whatsAppHeaderSchema.default({ type: "none" }),
  body: looseText.default(""),
  /** By variable key, see `whatsAppVariables`. */
  samples: z.record(z.string().max(100), z.string().max(1024)).default({}),
  footer: text(1024).default(""),
  buttons: z.array(whatsAppButtonSchema).max(20).default([]),
  offer: z
    .object({ text: looseText, hasExpiration: z.boolean() })
    .nullable()
    .default(null),
  cards: z.array(whatsAppCardSchema).max(20).default([]),
  authentication: z
    .object({
      securityRecommendation: z.boolean(),
      codeExpirationMinutes: z.number().int().nullable(),
      buttonText: text(200),
    })
    .nullable()
    .default(null),
  validitySeconds: z.number().int().nullable().default(null),
});
export type WhatsAppTemplateDraft = z.infer<typeof whatsAppTemplateDraftSchema>;

// --- Variables ---

const VARIABLE = /\{\{\s*([^{}]*?)\s*\}\}/gu;

/** The names inside `{{...}}`, in order, repeats included. */
export function whatsAppVariableNames(value: string): string[] {
  return [...value.matchAll(VARIABLE)].map((match) => match[1]!);
}

export interface WhatsAppVariable {
  /**
   * What `samples` and a campaign's values are keyed by: "header.1",
   * "body.name", "button.0", "card.1.body.1", "card.1.button.0". A URL
   * button's one variable is keyed by the button's place.
   */
  key: string;
  name: string;
  part: "header" | "body" | "url";
}

/**
 * Every variable of a draft. A URL button's example is kept on the button
 * (`sample`), not in `samples`.
 */
export function whatsAppVariables(
  draft: WhatsAppTemplateDraft,
): WhatsAppVariable[] {
  const found = new Map<string, WhatsAppVariable>();
  const add = (
    prefix: string,
    part: WhatsAppVariable["part"],
    value: string,
  ) => {
    for (const name of whatsAppVariableNames(value)) {
      const key = `${prefix}.${name}`;
      found.set(key, { key, name, part });
    }
  };
  const addUrls = (prefix: string, buttons: readonly WhatsAppButton[]) => {
    buttons.forEach((button, index) => {
      if (button.type !== "url" || button.tracked) return;
      const name = whatsAppVariableNames(button.url)[0];
      if (name === undefined) return;
      const key = `${prefix}button.${index}`;
      found.set(key, { key, name, part: "url" });
    });
  };
  if (draft.category === "authentication") return [];
  if (draft.header.type === "text") add("header", "header", draft.header.text);
  add("body", "body", draft.body);
  addUrls("", draft.buttons);
  draft.cards.forEach((card, index) => {
    add(`card.${index}.body`, "body", card.body);
    addUrls(`card.${index}.`, card.buttons);
  });
  return [...found.values()];
}

export interface WhatsAppTrackedLink {
  /** The button's place, as in `whatsAppVariables`: "button.0", "card.1.button.0". */
  key: string;
  /** The button's words. */
  text: string;
}

/** The website buttons whose page is chosen for each message. */
export function whatsAppTrackedLinks(
  draft: WhatsAppTemplateDraft,
): WhatsAppTrackedLink[] {
  const inside = (prefix: string, buttons: readonly WhatsAppButton[]) =>
    buttons.flatMap((button, index) =>
      button.type === "url" && button.tracked
        ? [{ key: `${prefix}button.${index}`, text: button.text }]
        : [],
    );
  return [
    ...inside("", draft.buttons),
    ...draft.cards.flatMap((card, index) =>
      inside(`card.${index}.`, card.buttons),
    ),
  ];
}

/**
 * The quick replies brought together. Meta takes them all before or all
 * after the other buttons, so they stay on the side the first button is on.
 */
export function regroupWhatsAppButtons<T extends { type: string }>(
  buttons: readonly T[],
): T[] {
  const quick = buttons.filter((button) => button.type === "quick_reply");
  const others = buttons.filter((button) => button.type !== "quick_reply");
  return buttons[0]?.type === "quick_reply"
    ? [...quick, ...others]
    : [...others, ...quick];
}

// --- Rules ---

export interface WhatsAppTemplateProblem {
  /** A path into the draft, e.g. "body" or "cards.1.buttons.0.url". */
  field: string;
  message: string;
  /** Only an "error" stops the template being submitted. */
  severity: "error" | "warning";
}

const L = WHATSAPP_TEMPLATE_LIMITS;

type Report = (field: string, message: string) => void;

function checkVariables(
  value: string,
  field: string,
  draft: WhatsAppTemplateDraft,
  error: Report,
) {
  const names = whatsAppVariableNames(value);
  const rest = value.replace(VARIABLE, "");
  if (rest.includes("{{") || rest.includes("}}")) {
    error(field, "Write variables like {{1}} or {{first_name}}.");
  }
  if (names.length === 0) return;
  if (draft.parameterFormat === "positional") {
    const numbers = [...new Set(names)].map(Number);
    if (names.some((name) => !/^[1-9]\d*$/u.test(name))) {
      error(field, "Use numbered variables: {{1}}, {{2}}, {{3}}.");
    } else if (Math.max(...numbers) !== numbers.length) {
      error(field, "Number the variables 1, 2, 3 without skipping one.");
    }
  } else if (
    names.some((name) => !/^[a-z0-9_]+$/u.test(name) || /^\d+$/u.test(name))
  ) {
    error(
      field,
      "Name variables with small letters, digits and _, for example {{first_name}}.",
    );
  }
}

function checkBody(
  value: string,
  field: string,
  max: number,
  draft: WhatsAppTemplateDraft,
  error: Report,
) {
  if (value.length > max) {
    error(field, `Keep the message within ${max} characters.`);
  }
  const trimmed = value.trim();
  if (/^\{\{[^{}]*\}\}/u.test(trimmed) || /\{\{[^{}]*\}\}$/u.test(trimmed)) {
    error(field, "The message can't start or end with a variable.");
  }
  checkVariables(value, field, draft, error);
}

function isSecureAddress(value: string): boolean {
  return value.startsWith("https://") && isWebAddress(value);
}

function isWebAddress(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function checkButtons(
  buttons: readonly WhatsAppButton[],
  field: string,
  labelMax: number,
  draft: WhatsAppTemplateDraft,
  error: Report,
) {
  const labels = new Set<string>();
  let quickGroupEnded = false;
  let quickSeen = false;
  buttons.forEach((button, index) => {
    const at = `${field}.${index}`;
    if (button.type === "quick_reply") {
      if (quickGroupEnded) {
        error(at, "Keep all quick replies next to each other.");
      }
      quickSeen = true;
    } else if (quickSeen) {
      quickGroupEnded = true;
    }
    if (button.type === "copy_code") {
      const max =
        draft.kind === "limited_time_offer" ? L.offerCouponCode : L.couponCode;
      if (!button.sample.trim()) {
        error(`${at}.sample`, "Write an example offer code.");
      } else if (button.sample.length > max) {
        error(`${at}.sample`, `Keep the offer code within ${max} characters.`);
      }
      return;
    }
    const label = button.text.trim();
    if (!label) {
      error(`${at}.text`, "Name the button.");
    } else if (label.length > labelMax) {
      error(
        `${at}.text`,
        `Keep the button name within ${labelMax} characters.`,
      );
    } else if (whatsAppVariableNames(label).length) {
      error(`${at}.text`, "A button name can't have a variable.");
    } else if (labels.has(label.toLowerCase())) {
      error(`${at}.text`, "Give each button a different name.");
    }
    labels.add(label.toLowerCase());
    if (button.type === "phone") {
      if (
        button.phoneNumber.length > L.phoneNumber ||
        !/^\+[1-9]\d{6,18}$/u.test(button.phoneNumber)
      ) {
        error(
          `${at}.phoneNumber`,
          "Write the number with its country code, like +919876543210.",
        );
      }
    }
    if (button.type === "url" && !button.tracked) {
      const names = whatsAppVariableNames(button.url);
      if (button.url.length > L.buttonUrl) {
        error(
          `${at}.url`,
          `Keep the address within ${L.buttonUrl} characters.`,
        );
      } else if (!isWebAddress(button.url.replace(VARIABLE, "x"))) {
        error(`${at}.url`, "Use a full web address starting with https://");
      }
      if (names.length > 1) {
        error(`${at}.url`, "An address can have only one variable.");
      } else if (names.length === 1) {
        if (!/\{\{[^{}]*\}\}$/u.test(button.url)) {
          error(
            `${at}.url`,
            "Put the variable at the very end of the address.",
          );
        }
        // Meta numbers it even when the message's variables have names.
        if (names[0] !== "1") {
          error(`${at}.url`, "Write the variable in an address as {{1}}.");
        }
        if (!button.sample?.trim()) {
          error(`${at}.sample`, "Add an example for the address variable.");
        }
      }
    }
  });
  const count = (type: WhatsAppButtonType) =>
    buttons.filter((button) => button.type === type).length;
  if (buttons.length > L.buttons) {
    error(field, `Use at most ${L.buttons} buttons.`);
  }
  if (count("url") > L.urlButtons) {
    error(field, `Use at most ${L.urlButtons} website buttons.`);
  }
  if (count("phone") > L.phoneButtons) {
    error(field, "Use only one call button.");
  }
  if (count("whatsapp_call") > L.whatsappCallButtons) {
    error(field, "Use only one WhatsApp call button.");
  }
  if (count("copy_code") > L.copyCodeButtons) {
    error(field, "Use only one offer code button.");
  }
}

function checkMedia(
  header: WhatsAppHeader,
  field: string,
  error: Report,
): void {
  if (
    (header.type === "image" ||
      header.type === "video" ||
      header.type === "document") &&
    !header.mediaId
  ) {
    error(field, "Upload a file for the header.");
  }
}

function checkAuthentication(draft: WhatsAppTemplateDraft, error: Report) {
  const auth = draft.authentication;
  if (!auth) {
    error("authentication", "Set up the one-time passcode message.");
    return;
  }
  const minutes = auth.codeExpirationMinutes;
  if (
    minutes !== null &&
    (minutes < L.codeExpirationMinutesMin ||
      minutes > L.codeExpirationMinutesMax)
  ) {
    error(
      "authentication.codeExpirationMinutes",
      "The code can expire after 1 to 90 minutes.",
    );
  }
  if (!auth.buttonText.trim()) {
    error("authentication.buttonText", "Name the copy code button.");
  } else if (auth.buttonText.length > L.authenticationButtonText) {
    error(
      "authentication.buttonText",
      `Keep the button name within ${L.authenticationButtonText} characters.`,
    );
  }
  if (
    draft.header.type !== "none" ||
    draft.body.trim() ||
    draft.footer.trim() ||
    draft.buttons.length
  ) {
    error("body", "Meta fixes the wording of a passcode message.");
  }
}

function checkCarousel(draft: WhatsAppTemplateDraft, error: Report) {
  if (draft.header.type !== "none") {
    error("header", "A carousel has no header above its cards.");
  }
  if (draft.footer.trim()) error("footer", "A carousel has no footer.");
  if (draft.buttons.length) {
    error("buttons", "Put the buttons on the carousel's cards.");
  }
  const cards = draft.cards;
  if (cards.length < L.cardsMin || cards.length > L.cardsMax) {
    error("cards", `Add ${L.cardsMin} to ${L.cardsMax} cards.`);
  }
  const first = cards[0];
  if (!first) return;
  const shape = (card: WhatsAppCard) =>
    card.buttons.map((button) => button.type).join(",");
  cards.forEach((card, index) => {
    const at = `cards.${index}`;
    if (card.header.type !== "image" && card.header.type !== "video") {
      error(`${at}.header`, "Each card needs an image or a video.");
    } else if (card.header.type !== first.header.type) {
      error(`${at}.header`, "Use the same kind of file on every card.");
    }
    checkMedia(card.header, `${at}.header`, error);
    if (Boolean(card.body.trim()) !== Boolean(first.body.trim())) {
      error(`${at}.body`, "Write text on every card, or on none.");
    }
    checkBody(card.body, `${at}.body`, L.cardBody, draft, error);
    if (
      card.buttons.length < L.cardButtonsMin ||
      card.buttons.length > L.cardButtonsMax
    ) {
      error(`${at}.buttons`, "Each card needs one or two buttons.");
    }
    if (
      card.buttons.some(
        (button) =>
          button.type !== "quick_reply" &&
          button.type !== "url" &&
          button.type !== "phone",
      )
    ) {
      error(
        `${at}.buttons`,
        "A card can have quick reply, website and call buttons.",
      );
    }
    if (shape(card) !== shape(first)) {
      error(
        `${at}.buttons`,
        "Use the same buttons, in the same order, on every card.",
      );
    }
    checkButtons(card.buttons, `${at}.buttons`, L.cardButtonText, draft, error);
  });
}

/** Everything that would stop Meta taking this template, in plain words. */
export function whatsAppTemplateProblems(
  draft: WhatsAppTemplateDraft,
): WhatsAppTemplateProblem[] {
  const problems: WhatsAppTemplateProblem[] = [];
  const error: Report = (field, message) =>
    problems.push({ field, message, severity: "error" });

  if (!draft.name) {
    error("name", "Name the template.");
  } else if (!/^[a-z0-9_]+$/u.test(draft.name) || draft.name.length > L.name) {
    error("name", "Use only small letters, digits and _ in the name.");
  }
  if (!languageCodes.has(draft.language)) {
    error("language", "Pick a language from the list.");
  }

  const { category, kind } = draft;
  if (
    (category === "authentication") !== (kind === "one_time_passcode") ||
    (category !== "marketing" &&
      (kind === "limited_time_offer" || kind === "carousel"))
  ) {
    error("kind", "This type of template is not allowed in this category.");
    return problems;
  }

  const validity = draft.validitySeconds;
  if (validity !== null) {
    if (category === "marketing") {
      error(
        "validitySeconds",
        "A marketing message has no validity period to set.",
      );
    } else {
      const [min, max] =
        category === "utility"
          ? [L.utilityValiditySecondsMin, L.utilityValiditySecondsMax]
          : [
              L.authenticationValiditySecondsMin,
              L.authenticationValiditySecondsMax,
            ];
      if (validity < min || validity > max) {
        error(
          "validitySeconds",
          `Set the validity period between ${min} and ${max} seconds.`,
        );
      }
    }
  }

  if (category === "authentication") {
    checkAuthentication(draft, error);
    return problems;
  }

  const offer = kind === "limited_time_offer";
  if (!draft.body.trim()) error("body", "Write the message.");
  checkBody(draft.body, "body", offer ? L.offerBody : L.body, draft, error);

  if (kind === "carousel") {
    checkCarousel(draft, error);
  } else {
    if (draft.cards.length) {
      error("cards", "Only a carousel has cards.");
    }
    const header = draft.header;
    if (header.type === "text") {
      if (!header.text.trim()) error("header", "Write the header text.");
      if (header.text.length > L.headerText) {
        error("header", `Keep the header within ${L.headerText} characters.`);
      }
      if (whatsAppVariableNames(header.text).length > 1) {
        error("header", "The header can have only one variable.");
      }
      checkVariables(header.text, "header", draft, error);
    }
    checkMedia(header, "header", error);
    checkButtons(draft.buttons, "buttons", L.buttonText, draft, error);
    if (draft.footer.length > L.footer) {
      error("footer", `Keep the footer within ${L.footer} characters.`);
    }
    if (/\{\{|\}\}/u.test(draft.footer)) {
      error("footer", "The footer can't have variables.");
    }
  }

  if (offer) {
    if (!["none", "image", "video"].includes(draft.header.type)) {
      error("header", "A limited-time offer takes an image, a video or none.");
    }
    if (draft.footer.trim()) {
      error("footer", "A limited-time offer has no footer.");
    }
    if (!draft.offer?.text.trim()) {
      error("offer.text", "Write the offer heading.");
    } else if (draft.offer.text.length > L.offerText) {
      error(
        "offer.text",
        `Keep the offer heading within ${L.offerText} characters.`,
      );
    }
    if (!draft.buttons.some((button) => button.type === "url")) {
      error("buttons", "Add a website button for the offer.");
    }
    if (
      draft.buttons.some(
        (button) => button.type !== "url" && button.type !== "copy_code",
      )
    ) {
      error(
        "buttons",
        "A limited-time offer takes an offer code and website buttons.",
      );
    }
  } else if (draft.offer) {
    error("offer", "Only a limited-time offer has an offer heading.");
  }

  const variables = whatsAppVariables(draft);
  for (const variable of variables) {
    if (variable.part !== "url" && !draft.samples[variable.key]?.trim()) {
      error(
        `samples.${variable.key}`,
        `Add an example for {{${variable.name}}}.`,
      );
    }
  }
  const inBody = variables.filter((variable) =>
    variable.key.startsWith("body."),
  ).length;
  const words = draft.body.replace(VARIABLE, " ").match(/\S+/gu)?.length ?? 0;
  if (inBody > 0 && words < inBody * 3) {
    problems.push({
      field: "body",
      message:
        "Meta may reject a message with many variables and few words. Add more text.",
      severity: "warning",
    });
  }
  return problems;
}

// --- Starter templates ---

export interface WhatsAppStarterTemplate {
  id: string;
  title: string;
  description: string;
  draft: WhatsAppTemplateDraft;
}

const starter = (
  id: string,
  title: string,
  description: string,
  draft: Partial<WhatsAppTemplateDraft> & { body: string },
): WhatsAppStarterTemplate => ({
  id,
  title,
  description,
  draft: {
    name: id,
    language: "en",
    category: "marketing",
    kind: "standard",
    parameterFormat: "named",
    header: { type: "none" },
    samples: {},
    footer: "",
    buttons: [],
    offer: null,
    cards: [],
    authentication: null,
    validitySeconds: null,
    ...draft,
  },
});

/** A starter's address is an example the creator replaces with their own. */
const link = (label: string): WhatsAppButton => ({
  type: "url",
  text: label,
  url: "https://example.com/courses",
});
const stop: WhatsAppButton = {
  type: "quick_reply",
  text: "Stop promotions",
  optOut: true,
};
const REPLY_STOP = "Reply STOP to stop offers";
const COURSE_SAMPLES = {
  "body.first_name": "Asha",
  "body.course_name": "Web Development",
};

export const WHATSAPP_STARTER_TEMPLATES: readonly WhatsAppStarterTemplate[] = [
  starter(
    "new_course_launch",
    "New course launch",
    "Tell students about a course that just opened.",
    {
      header: { type: "text", text: "A new course is here" },
      body: "Hi {{first_name}}, our new course {{course_name}} is open now. Take a look at what you will learn and start when you like.",
      samples: COURSE_SAMPLES,
      footer: REPLY_STOP,
      buttons: [link("View course"), stop],
    },
  ),
  starter(
    "limited_time_offer",
    "Limited-time offer",
    "A discount with a countdown and a code to copy.",
    {
      kind: "limited_time_offer",
      body: "Hi {{first_name}}, {{course_name}} is at a lower price for a short time. Copy the code and use it when you pay.",
      samples: COURSE_SAMPLES,
      offer: { text: "Offer ends soon", hasExpiration: true },
      buttons: [
        { type: "copy_code", sample: "SAVE20" },
        link("Get the course"),
      ],
    },
  ),
  starter(
    "festival_offer",
    "Festival offer with code",
    "Wish students well and share a code.",
    {
      header: { type: "text", text: "A festive offer for you" },
      body: "Hi {{first_name}}, happy holidays from {{academy_name}}. Use the code below on any course this week.",
      samples: {
        "body.first_name": "Asha",
        "body.academy_name": "Our Academy",
      },
      footer: REPLY_STOP,
      buttons: [
        { type: "copy_code", sample: "FESTIVE25" },
        link("Browse courses"),
        stop,
      ],
    },
  ),
  starter(
    "live_workshop_invite",
    "Live workshop invite",
    "Invite students to a live session.",
    {
      header: { type: "text", text: "You are invited" },
      body: "Hi {{first_name}}, join our live workshop on {{workshop_name}}. It is on {{workshop_date}}. Save your seat now.",
      samples: {
        "body.first_name": "Asha",
        "body.workshop_name": "Git basics",
        "body.workshop_date": "Saturday at 6 pm",
      },
      footer: REPLY_STOP,
      buttons: [link("Save my seat"), stop],
    },
  ),
  starter(
    "finish_your_checkout",
    "Finish your checkout",
    "Remind someone who did not complete a purchase.",
    {
      body: "Hi {{first_name}}, you were about to join {{course_name}}. Your place is waiting whenever you are ready.",
      samples: COURSE_SAMPLES,
      footer: REPLY_STOP,
      buttons: [link("Complete purchase"), stop],
    },
  ),
  starter(
    "start_learning",
    "Start learning",
    "Nudge a student who has not opened their course.",
    {
      body: "Hi {{first_name}}, your course {{course_name}} is ready. The first lesson is a good place to begin today.",
      samples: COURSE_SAMPLES,
      footer: REPLY_STOP,
      buttons: [link("Start the first lesson"), stop],
    },
  ),
  starter(
    "come_back",
    "Come back",
    "Welcome back a student who has been away.",
    {
      body: "Hi {{first_name}}, it has been a while. Your course {{course_name}} is where you left it. Pick up with one short lesson.",
      samples: COURSE_SAMPLES,
      footer: REPLY_STOP,
      buttons: [link("Continue learning"), stop],
    },
  ),
  starter(
    "course_update",
    "Course update",
    "News about a course the student already has.",
    {
      category: "utility",
      body: "Hi {{first_name}}, there is an update in your course {{course_name}}. Open it to see what changed.",
      samples: COURSE_SAMPLES,
      buttons: [link("Open course")],
    },
  ),
  starter("feedback", "Feedback", "Ask how a course is going.", {
    body: "Hi {{first_name}}, how is {{course_name}} going for you? Your answer helps us make it better.",
    samples: COURSE_SAMPLES,
    footer: REPLY_STOP,
    buttons: [
      { type: "quick_reply", text: "Going well" },
      { type: "quick_reply", text: "I need help" },
      stop,
    ],
  }),
];

// --- Status ---

export const whatsAppMarketingStatusResponseSchema = z.object({
  /** The number, account and token are set and Meta answers. */
  connected: z.boolean(),
  /** WHATSAPP_MARKETING_ENABLED. */
  sendingEnabled: z.boolean(),
  phoneNumber: z.string().nullable(),
  verifiedName: z.string().nullable(),
  quality: z.enum(WHATSAPP_TEMPLATE_QUALITIES),
  /** People a day; null when Meta sets no limit. */
  dailyLimit: z.number().int().nullable(),
  reservedForCodes: z.number().int(),
  usedLast24Hours: z.number().int(),
  /** Offers that may still go out now; null when unlimited. */
  leftNow: z.number().int().nullable(),
});
export type WhatsAppMarketingStatusResponse = z.infer<
  typeof whatsAppMarketingStatusResponseSchema
>;

// --- Templates ---

const dateTime = z.string();

export const whatsAppTemplateSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  language: z.string(),
  category: z.enum(WHATSAPP_TEMPLATE_CATEGORIES),
  kind: z.enum(WHATSAPP_TEMPLATE_KINDS),
  status: z.enum(WHATSAPP_TEMPLATE_STATUSES),
  quality: z.enum(WHATSAPP_TEMPLATE_QUALITIES),
  rejectionReason: z.string().nullable(),
  statusDetail: z.string().nullable(),
  /** The sign-in code template: it can't be changed or deleted here. */
  locked: z.boolean(),
  /** False for one made in Meta with parts we can't edit: view only. */
  editable: z.boolean(),
  /** The start of what it says. */
  excerpt: z.string(),
  updatedAt: dateTime,
  /** Set once it was deleted; only our record of it is left. */
  deletedAt: dateTime.nullable(),
  /** Messages sent with it from here, and how many were opened. */
  sent: z.number().int(),
  read: z.number().int(),
});
export type WhatsAppTemplateSummary = z.infer<
  typeof whatsAppTemplateSummarySchema
>;

export const whatsAppTemplateDetailSchema =
  whatsAppTemplateSummarySchema.extend({
    metaTemplateId: z.string().nullable(),
    draft: whatsAppTemplateDraftSchema.nullable(),
    /** What Meta still allows for an approved template; null otherwise. */
    editsLeft: z
      .object({ today: z.number().int(), month: z.number().int() })
      .nullable(),
    /** Messages scheduled, sending or paused with it now. */
    inUse: z.number().int(),
    /** Meta's components as last seen. */
    components: z.array(z.record(z.string(), z.unknown())),
    headerMediaUrl: z.string().nullable(),
    submittedAt: dateTime.nullable(),
    lastSyncedAt: dateTime.nullable(),
    createdAt: dateTime,
  });
export type WhatsAppTemplateDetail = z.infer<
  typeof whatsAppTemplateDetailSchema
>;

const limit = z.coerce.number().int().min(1).max(100).default(25);
const cursor = z.string().max(300).optional();

export const whatsAppTemplateListQuerySchema = z.object({
  cursor,
  limit,
  search: z.string().trim().max(100).optional(),
  category: z.enum(WHATSAPP_TEMPLATE_CATEGORIES).optional(),
  language: z.string().max(10).optional(),
  /** "deleted" lists the ones that are gone, which no other status does. */
  status: z.enum([...WHATSAPP_TEMPLATE_STATUSES, "deleted"]).optional(),
});
export type WhatsAppTemplateListQuery = z.infer<
  typeof whatsAppTemplateListQuerySchema
>;

export const whatsAppTemplateListResponseSchema = z.object({
  templates: z.array(whatsAppTemplateSummarySchema),
  nextCursor: z.string().nullable(),
});
export type WhatsAppTemplateListResponse = z.infer<
  typeof whatsAppTemplateListResponseSchema
>;

export const duplicateWhatsAppTemplateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(L.name).optional(),
    language: z.string().min(2).max(10).optional(),
  })
  .refine((value) => value.name || value.language, {
    message: "Give a new name or another language",
  });
export type DuplicateWhatsAppTemplateRequest = z.infer<
  typeof duplicateWhatsAppTemplateRequestSchema
>;

export const getWhatsAppTemplateQuerySchema = z.object({
  /** Finds one that was deleted too: our record of it stays. */
  deleted: z.enum(["true", "false"]).default("false"),
});
export type GetWhatsAppTemplateQuery = z.infer<
  typeof getWhatsAppTemplateQuerySchema
>;

export const deleteWhatsAppTemplateQuerySchema = z.object({
  allLanguages: z.enum(["true", "false"]).default("false"),
});
export type DeleteWhatsAppTemplateQuery = z.infer<
  typeof deleteWhatsAppTemplateQuerySchema
>;

export const whatsAppDeletedResponseSchema = z.object({
  deleted: z.literal(true),
});
export type WhatsAppDeletedResponse = z.infer<
  typeof whatsAppDeletedResponseSchema
>;

export const whatsAppTemplateSyncResponseSchema = z.object({
  added: z.number().int(),
  updated: z.number().int(),
  removed: z.number().int(),
});
export type WhatsAppTemplateSyncResponse = z.infer<
  typeof whatsAppTemplateSyncResponseSchema
>;

// --- Header files ---

export const WHATSAPP_MEDIA_KINDS = ["image", "video", "document"] as const;
export type WhatsAppMediaKind = (typeof WHATSAPP_MEDIA_KINDS)[number];

export const WHATSAPP_MEDIA_TYPES: Record<
  WhatsAppMediaKind,
  { contentTypes: readonly string[]; maxBytes: number }
> = {
  image: { contentTypes: ["image/jpeg", "image/png"], maxBytes: L.imageBytes },
  video: { contentTypes: ["video/mp4"], maxBytes: L.videoBytes },
  document: {
    contentTypes: ["application/pdf"],
    maxBytes: L.documentBytes,
  },
};

export const whatsAppMediaPresignRequestSchema = z.object({
  kind: z.enum(WHATSAPP_MEDIA_KINDS),
  contentType: z.string().max(100),
  size: z.number().int().positive().max(L.documentBytes),
  fileName: z.string().trim().min(1).max(200),
});
export type WhatsAppMediaPresignRequest = z.infer<
  typeof whatsAppMediaPresignRequestSchema
>;

export const whatsAppMediaPresignResponseSchema = z.object({
  mediaId: z.uuid(),
  /** PUT the file here, with its Content-Type. */
  uploadUrl: z.string(),
});
export type WhatsAppMediaPresignResponse = z.infer<
  typeof whatsAppMediaPresignResponseSchema
>;

export const whatsAppMediaResponseSchema = z.object({
  mediaId: z.uuid(),
  url: z.string(),
  contentType: z.string(),
  fileName: z.string(),
  size: z.number().int(),
});
export type WhatsAppMediaResponse = z.infer<typeof whatsAppMediaResponseSchema>;

// --- Audiences ---

/*
 * The same JSON shape as the email audiences, so one picker serves both.
 */
const courseIds = z.array(z.uuid()).max(50);

export const whatsAppSegmentSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("all") }),
  // Only the people added by hand or from lists.
  z.object({ type: z.literal("none") }),
  z.object({
    type: z.literal("bought"),
    courseIds: courseIds.min(1, "Pick a course"),
  }),
  z.object({
    type: z.literal("not_bought"),
    courseIds: courseIds.min(1, "Pick a course"),
  }),
  z.object({
    type: z.literal("workshop"),
    workshopId: z.uuid(),
    attendance: z.enum(["all", "attended", "missed"]).default("all"),
  }),
  z.object({ type: z.literal("new"), days: z.number().int().min(1).max(365) }),
  z.object({
    type: z.literal("inactive"),
    days: z.number().int().min(3).max(365),
  }),
  // No courses: bought any course and never started it.
  z.object({
    type: z.literal("not_started"),
    courseIds: courseIds.default([]),
  }),
  // Tapped a link or replied, and bought nothing since.
  z.object({
    type: z.literal("leads"),
    days: z.number().int().min(1).max(365),
  }),
]);
export type WhatsAppSegment = z.infer<typeof whatsAppSegmentSchema>;
export type WhatsAppSegmentType = WhatsAppSegment["type"];

export const whatsAppAudienceSchema = z.object({
  segment: whatsAppSegmentSchema,
  /** Leave out anyone who has any of these courses. */
  excludeCourseIds: courseIds.default([]),
  ...marketingAudiencePeopleShape,
});
export type WhatsAppAudience = z.infer<typeof whatsAppAudienceSchema>;

export const DEFAULT_WHATSAPP_AUDIENCE: WhatsAppAudience = {
  segment: { type: "all" },
  excludeCourseIds: [],
};

export const whatsAppAudiencePreviewRequestSchema = z.object({
  audience: whatsAppAudienceSchema,
  ...marketingAudiencePreviewShape,
});
export type WhatsAppAudiencePreviewRequest = z.infer<
  typeof whatsAppAudiencePreviewRequestSchema
>;

export const whatsAppAudienceCountRequestSchema = z.object({
  audience: whatsAppAudienceSchema,
});
export type WhatsAppAudienceCountRequest = z.infer<
  typeof whatsAppAudienceCountRequestSchema
>;

export const whatsAppAudienceCountResponseSchema = z.object({
  canGetIt: z.number().int(),
  leftOut: z.object({
    noVerifiedNumber: z.number().int(),
    notAgreed: z.number().int(),
    stopped: z.number().int(),
    usNumber: z.number().int(),
  }),
});
export type WhatsAppAudienceCountResponse = z.infer<
  typeof whatsAppAudienceCountResponseSchema
>;

// --- Campaigns ---

export const WHATSAPP_CAMPAIGN_STATUSES = [
  "draft",
  "scheduled",
  "sending",
  "paused",
  "sent",
  "cancelled",
] as const;
export type WhatsAppCampaignStatus =
  (typeof WHATSAPP_CAMPAIGN_STATUSES)[number];

export const WHATSAPP_RECIPIENT_STATUSES = [
  "pending",
  "sending",
  "sent",
  "delivered",
  "read",
  "failed",
  "skipped",
] as const;
export type WhatsAppRecipientStatus =
  (typeof WHATSAPP_RECIPIENT_STATUSES)[number];

const value = z.string().trim().max(1024);

/** What fills one variable for each person. */
export const whatsAppVariableValueSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("first_name"), fallback: value.min(1) }),
  z.object({ source: z.literal("full_name"), fallback: value.min(1) }),
  z.object({ source: z.literal("academy_name") }),
  z.object({ source: z.literal("text"), value: value.min(1) }),
]);
export type WhatsAppVariableValue = z.infer<typeof whatsAppVariableValueSchema>;

/** The key of the offer code in a campaign's values. */
export const WHATSAPP_COPY_CODE_KEY = "copy_code";

/** Where a tracked button takes people. */
export const whatsAppLinkTargetSchema = z.discriminatedUnion("to", [
  z.object({
    to: z.literal("course"),
    courseId: z.uuid(),
    /** Opens it ready to buy, with the message's offer code applied. */
    checkout: z.boolean().default(false),
  }),
  z.object({ to: z.literal("workshop"), workshopId: z.uuid() }),
  z.object({
    to: z.literal("address"),
    url: z
      .string()
      .trim()
      .max(WHATSAPP_TEMPLATE_LIMITS.buttonUrl)
      .refine(isSecureAddress, "Use a full web address starting with https://"),
  }),
]);
export type WhatsAppLinkTarget = z.infer<typeof whatsAppLinkTargetSchema>;

export const whatsAppCampaignVariablesSchema = z.object({
  /**
   * By variable key (see `whatsAppVariables`). An offer code is
   * `WHATSAPP_COPY_CODE_KEY`, needed before a template with one is sent.
   */
  values: z
    .record(z.string().max(100), whatsAppVariableValueSchema)
    .default({}),
  /** Where each tracked button goes, by key (see `whatsAppTrackedLinks`). */
  links: z.record(z.string().max(100), whatsAppLinkTargetSchema).optional(),
  /** A file for the header in place of the template's own. */
  headerMediaId: z.uuid().optional(),
  location: z
    .object({
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      name: value.min(1),
      address: value.min(1),
    })
    .optional(),
  offerExpiresAt: z.iso.datetime({ offset: true }).optional(),
});
export type WhatsAppCampaignVariables = z.infer<
  typeof whatsAppCampaignVariablesSchema
>;

const campaignName = z.string().trim().min(1, "Name the campaign").max(120);
const campaignDescription = z.string().trim().max(MARKETING_DESCRIPTION_MAX);

export const createWhatsAppCampaignRequestSchema = z.object({
  name: campaignName,
  description: campaignDescription.optional(),
  templateId: z.uuid(),
  variables: whatsAppCampaignVariablesSchema.default({ values: {} }),
  audience: whatsAppAudienceSchema.default(DEFAULT_WHATSAPP_AUDIENCE),
});
export type CreateWhatsAppCampaignRequest = z.infer<
  typeof createWhatsAppCampaignRequestSchema
>;

export const updateWhatsAppCampaignRequestSchema = z.object({
  name: campaignName.optional(),
  description: campaignDescription.optional(),
  templateId: z.uuid().optional(),
  variables: whatsAppCampaignVariablesSchema.optional(),
  audience: whatsAppAudienceSchema.optional(),
});
export type UpdateWhatsAppCampaignRequest = z.infer<
  typeof updateWhatsAppCampaignRequestSchema
>;

export const scheduleWhatsAppCampaignRequestSchema = z.object({
  scheduledAt: z.iso.datetime({ offset: true }),
});
export type ScheduleWhatsAppCampaignRequest = z.infer<
  typeof scheduleWhatsAppCampaignRequestSchema
>;

export const whatsAppCampaignCountsSchema = z.object({
  total: z.number().int(),
  pending: z.number().int(),
  /** Left us, whatever happened next. */
  sent: z.number().int(),
  delivered: z.number().int(),
  read: z.number().int(),
  clicked: z.number().int(),
  replied: z.number().int(),
  failed: z.number().int(),
  skipped: z.number().int(),
  stopped: z.number().int(),
});
export type WhatsAppCampaignCounts = z.infer<
  typeof whatsAppCampaignCountsSchema
>;

export const whatsAppCampaignSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  templateId: z.uuid(),
  templateName: z.string(),
  templateLanguage: z.string(),
  status: z.enum(WHATSAPP_CAMPAIGN_STATUSES),
  pauseReason: z.string().nullable(),
  variables: whatsAppCampaignVariablesSchema,
  audience: whatsAppAudienceSchema,
  scheduledAt: dateTime.nullable(),
  startedAt: dateTime.nullable(),
  finishedAt: dateTime.nullable(),
  createdAt: dateTime,
  updatedAt: dateTime,
  counts: whatsAppCampaignCountsSchema,
});
export type WhatsAppCampaign = z.infer<typeof whatsAppCampaignSchema>;

export const whatsAppCampaignListQuerySchema = z.object({
  cursor,
  limit,
  search: z.string().trim().max(100).optional(),
  status: z.enum(WHATSAPP_CAMPAIGN_STATUSES).optional(),
});
export type WhatsAppCampaignListQuery = z.infer<
  typeof whatsAppCampaignListQuerySchema
>;

export const whatsAppCampaignListResponseSchema = z.object({
  campaigns: z.array(whatsAppCampaignSchema),
  nextCursor: z.string().nullable(),
});
export type WhatsAppCampaignListResponse = z.infer<
  typeof whatsAppCampaignListResponseSchema
>;

export const whatsAppCampaignTestResponseSchema = z.object({
  sent: z.literal(true),
});
export type WhatsAppCampaignTestResponse = z.infer<
  typeof whatsAppCampaignTestResponseSchema
>;

const testNumber = z.string().max(20);
const testValues = z.record(z.string().max(100), value.min(1));

/** One approved template to one number, to see it on a phone. */
export const sendWhatsAppTemplateRequestSchema = z.object({
  /** With the country code: +919876543210. */
  phoneNo: testNumber,
  /** By variable key; what is left out is filled with the template's sample. */
  values: testValues.default({}),
});
export type SendWhatsAppTemplateRequest = z.input<
  typeof sendWhatsAppTemplateRequestSchema
>;

/**
 * A campaign's test. Empty: to one's own number, only when the campaign is
 * finished. With a number or words: to try it, finished or not.
 */
export const sendWhatsAppTestRequestSchema = z
  .object({
    phoneNo: testNumber.optional(),
    values: testValues.optional(),
  })
  .nullish();
export type SendWhatsAppTestRequest = z.input<
  typeof sendWhatsAppTestRequestSchema
>;

export const whatsAppCampaignReportResponseSchema = z.object({
  campaign: whatsAppCampaignSchema,
  /** Paid orders within 7 days after a tap on one of its links. */
  sales: marketingSalesSchema,
  /** Why messages failed or were not sent, most common first. */
  problems: z.array(
    z.object({
      status: z.enum(["failed", "skipped"]),
      reason: z.string(),
      count: z.number().int(),
    }),
  ),
});
export type WhatsAppCampaignReportResponse = z.infer<
  typeof whatsAppCampaignReportResponseSchema
>;

/** The same groups as the report's numbers. */
export const WHATSAPP_RECIPIENT_FILTERS = [
  "all",
  "delivered",
  "read",
  "clicked",
  "replied",
  "stopped",
  "unsent",
  "waiting",
] as const;
export type WhatsAppRecipientFilter =
  (typeof WHATSAPP_RECIPIENT_FILTERS)[number];

export const whatsAppRecipientListQuerySchema = z.object({
  cursor,
  limit,
  filter: z.enum(WHATSAPP_RECIPIENT_FILTERS).default("all"),
  /** A name, username or number. */
  search: z.string().trim().max(100).optional(),
});
export type WhatsAppRecipientListQuery = z.infer<
  typeof whatsAppRecipientListQuerySchema
>;

export const whatsAppRecipientSchema = z.object({
  id: z.uuid(),
  userId: z.uuid().nullable(),
  name: z.string(),
  phoneNo: z.string(),
  status: z.enum(WHATSAPP_RECIPIENT_STATUSES),
  reason: z.string().nullable(),
  sentAt: dateTime.nullable(),
  deliveredAt: dateTime.nullable(),
  readAt: dateTime.nullable(),
  clickedAt: dateTime.nullable(),
  repliedAt: dateTime.nullable(),
  stoppedAt: dateTime.nullable(),
});
export type WhatsAppRecipient = z.infer<typeof whatsAppRecipientSchema>;

export const whatsAppRecipientListResponseSchema = z.object({
  recipients: z.array(whatsAppRecipientSchema),
  nextCursor: z.string().nullable(),
});
export type WhatsAppRecipientListResponse = z.infer<
  typeof whatsAppRecipientListResponseSchema
>;

// --- Learner consent ---

/** GET and PUT /v1/notifications/whatsapp-offers. */
export const whatsAppOffersSchema = z.object({ agreed: z.boolean() });
export type WhatsAppOffers = z.infer<typeof whatsAppOffersSchema>;
