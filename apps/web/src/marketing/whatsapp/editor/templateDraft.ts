import {
  WHATSAPP_TEMPLATE_LIMITS as LIMITS,
  whatsAppVariableNames,
  type WhatsAppButton,
  type WhatsAppCard,
  type WhatsAppHeader,
  type WhatsAppParameterFormat,
  type WhatsAppTemplateCategory,
  type WhatsAppTemplateDetail,
  type WhatsAppTemplateDraft,
  type WhatsAppTemplateKind,
} from "@veolms/contracts";

/** A typed name as Meta takes it: a space becomes `_`, capitals small. */
export function toTemplateName(value: string): string {
  return value
    .toLowerCase()
    .replace(/\s/gu, "_")
    .replace(/[^a-z0-9_]/gu, "")
    .slice(0, LIMITS.name);
}

export function blankDraft(): WhatsAppTemplateDraft {
  return {
    name: "",
    language: "en",
    category: "marketing",
    kind: "standard",
    parameterFormat: "positional",
    header: { type: "none" },
    body: "",
    samples: {},
    footer: "",
    buttons: [],
    offer: null,
    cards: [],
    authentication: null,
    validitySeconds: null,
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether a draft kept on the device still has what the editor reads: an
 * unfinished one is fine, one in an older shape is not.
 */
export function isDraftShaped(value: unknown): value is WhatsAppTemplateDraft {
  if (!isObject(value)) return false;
  const { header, buttons, cards, samples } = value;
  return (
    Object.entries(blankDraft()).every(
      ([name, blank]) =>
        typeof blank !== "string" || typeof value[name] === "string",
    ) &&
    isObject(header) &&
    isObject(samples) &&
    Array.isArray(buttons) &&
    buttons.every(isObject) &&
    Array.isArray(cards) &&
    cards.every(
      (card) =>
        isObject(card) &&
        isObject(card.header) &&
        Array.isArray(card.buttons) &&
        typeof card.body === "string",
    )
  );
}

export type MediaHeaderType = "image" | "video" | "document";

export function emptyHeader(type: WhatsAppHeader["type"]): WhatsAppHeader {
  switch (type) {
    case "none":
    case "location":
      return { type };
    case "text":
      return { type, text: "" };
    default:
      return { type, mediaId: "", url: "", contentType: "", fileName: "" };
  }
}

export const emptyCard = (like?: WhatsAppCard): WhatsAppCard => ({
  header: emptyHeader(like?.header.type === "video" ? "video" : "image"),
  body: "",
  buttons: like
    ? like.buttons.map((button) => newButton(button.type))
    : [newButton("url")],
});

export function newButton(
  type: WhatsAppButton["type"],
  optOut = false,
): WhatsAppButton {
  switch (type) {
    case "quick_reply":
      return optOut
        ? { type, text: "Stop promotions", optOut: true }
        : { type, text: "Quick reply" };
    case "url":
      return { type, text: "Visit website", url: "", tracked: true };
    case "phone":
      return { type, text: "Call phone number", phoneNumber: "" };
    case "whatsapp_call":
      return { type, text: "Call on WhatsApp", activeDays: 7 };
    case "copy_code":
      return { type, sample: "" };
  }
}

/** A ready example's links are chosen when a campaign is sent. */
export const fromExample = (
  example: WhatsAppTemplateDraft,
): WhatsAppTemplateDraft => ({
  ...example,
  buttons: example.buttons.map((button) =>
    button.type === "url" ? { ...button, url: "", tracked: true } : button,
  ),
});

/** The same button as another type; words the creator wrote are kept. */
export function changeButtonType(
  button: WhatsAppButton,
  to: { type: WhatsAppButton["type"]; optOut?: boolean },
): WhatsAppButton {
  const next = newButton(to.type, to.optOut);
  if (button.type === "copy_code" || next.type === "copy_code") return next;
  const optOut = button.type === "quick_reply" && button.optOut;
  const usual = newButton(button.type, optOut);
  const untouched = "text" in usual && usual.text === button.text;
  return untouched || to.optOut ? next : { ...next, text: button.text };
}

/** Moves the draft to another category and type, keeping what still fits. */
export function withType(
  draft: WhatsAppTemplateDraft,
  category: WhatsAppTemplateCategory,
  kind: WhatsAppTemplateKind,
): WhatsAppTemplateDraft {
  const base: WhatsAppTemplateDraft = {
    ...draft,
    category,
    kind,
    offer: null,
    cards: [],
    authentication: null,
    validitySeconds: category === draft.category ? draft.validitySeconds : null,
  };
  if (kind === "one_time_passcode") {
    return {
      ...base,
      header: { type: "none" },
      body: "",
      footer: "",
      buttons: [],
      samples: {},
      authentication: draft.authentication ?? {
        securityRecommendation: true,
        codeExpirationMinutes: 10,
        buttonText: "Copy code",
      },
    };
  }
  if (kind === "carousel") {
    const cards = draft.cards.length ? draft.cards : [emptyCard(), emptyCard()];
    return {
      ...base,
      header: { type: "none" },
      footer: "",
      buttons: [],
      cards,
    };
  }
  if (kind === "limited_time_offer") {
    const fits = ["none", "image", "video"].includes(draft.header.type);
    const buttons = draft.buttons.filter(
      (button) => button.type === "url" || button.type === "copy_code",
    );
    return {
      ...base,
      header: fits ? draft.header : { type: "none" },
      footer: "",
      buttons: buttons.some((button) => button.type === "url")
        ? buttons
        : [newButton("copy_code"), newButton("url")],
      offer: draft.offer ?? { text: "", hasExpiration: true },
    };
  }
  return base;
}

/**
 * Card examples are kept by the card's place; after cards move, `order` says
 * which old card now stands at each place.
 */
export function samplesForCards(
  samples: Readonly<Record<string, string>>,
  order: readonly number[],
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(samples)) {
    const match = /^card\.(\d+)\.(.*)$/u.exec(key);
    if (!match) next[key] = value;
    else {
      const place = order.indexOf(Number(match[1]));
      if (place >= 0) next[`card.${place}.${match[2]}`] = value;
    }
  }
  return next;
}

/** The text with `{{…}}` put at the cursor, and where to select after it. */
export function insertVariable(
  value: string,
  start: number,
  end: number,
  format: WhatsAppParameterFormat,
): { value: string; selection: [number, number] } {
  const used = whatsAppVariableNames(value);
  let name: string;
  if (format === "positional") {
    const numbers = used.map(Number).filter((number) => number > 0);
    name = String(numbers.length ? Math.max(...numbers) + 1 : 1);
  } else {
    name = "first_name";
    for (let index = 2; used.includes(name); index += 1) {
      name = `variable_${index}`;
    }
  }
  const next = `${value.slice(0, start)}{{${name}}}${value.slice(end)}`;
  // A name is left selected, so it can be typed over.
  return {
    value: next,
    selection:
      format === "named"
        ? [start + 2, start + 2 + name.length]
        : [start + name.length + 4, start + name.length + 4],
  };
}

/** A template with no draft (made in Meta): what its parts say, to show it. */
export function previewDraftOf(
  template: WhatsAppTemplateDetail,
): WhatsAppTemplateDraft {
  if (template.draft) return template.draft;
  const part = (type: string) =>
    template.components.find(
      (component) => String(component["type"]).toUpperCase() === type,
    );
  const textOf = (type: string) => {
    const text = part(type)?.["text"];
    return typeof text === "string" ? text : "";
  };
  const buttons = part("BUTTONS")?.["buttons"];
  return {
    ...blankDraft(),
    name: template.name,
    language: template.language,
    category: template.category,
    header: textOf("HEADER")
      ? { type: "text", text: textOf("HEADER") }
      : { type: "none" },
    body: textOf("BODY"),
    footer: textOf("FOOTER"),
    buttons: Array.isArray(buttons)
      ? buttons.map((button: { text?: unknown }) => ({
          type: "quick_reply" as const,
          text: typeof button.text === "string" ? button.text : "",
        }))
      : [],
  };
}
