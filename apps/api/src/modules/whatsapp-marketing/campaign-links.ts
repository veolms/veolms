/**
 * Tracked links. A template's button opens our own page, which notes the tap
 * and sends the person on to the course, workshop or address chosen for that
 * message. The token at the end of the address names the person's row and
 * the button, never the address itself, and is signed: it can't send anyone
 * elsewhere, and nobody can mark another person's message as tapped.
 */
import crypto from "node:crypto";

import type { WhatsAppTemplateDraft } from "@veolms/contracts";

import { config } from "../../config.ts";
import { siteUrl } from "../marketing/marketing-render.ts";
import { apiBaseUrl } from "../notifications/email-unsubscribe.ts";

export interface LinkClaims {
  /** "test" is a message sent to oneself: its taps aren't counted. */
  kind: "recipient" | "test";
  /** The recipient's row; of a test, the campaign or the template. */
  id: string;
  place: number;
}

const PATH = "/v1/whatsapp/c/";
const KINDS = ["recipient", "test"] as const;
/** Cards' buttons come after any the message itself can have. */
const CARDS_FROM = 100;
const SIGNATURE_BYTES = 12;
/** Kind, UUID and place. */
const PAYLOAD_BYTES = 18;

/** "button.2" → 2, "card.1.button.0" → 110. */
export function linkPlace(key: string): number {
  const [, card, button] = /^(?:card\.(\d+)\.)?button\.(\d+)$/u.exec(key) ?? [];
  if (button === undefined) throw new Error(`Not a button: ${key}`);
  return card === undefined
    ? Number(button)
    : CARDS_FROM + Number(card) * 10 + Number(button);
}

export function linkKey(place: number): string {
  if (place < CARDS_FROM) return `button.${place}`;
  const inCards = place - CARDS_FROM;
  return `card.${Math.floor(inCards / 10)}.button.${inCards % 10}`;
}

const signature = (payload: Buffer, secret: string) =>
  crypto
    .createHmac("sha256", `whatsapp-link:${secret}`)
    .update(payload)
    .digest()
    .subarray(0, SIGNATURE_BYTES);

export function createLinkToken(
  { kind, id, place }: LinkClaims,
  secret: string = config.SESSION_SECRET,
): string {
  const payload = Buffer.concat([
    Buffer.from([KINDS.indexOf(kind)]),
    Buffer.from(id.replaceAll("-", ""), "hex"),
    Buffer.from([place]),
  ]);
  return Buffer.concat([payload, signature(payload, secret)]).toString(
    "base64url",
  );
}

export function readLinkToken(
  token: string,
  secret: string = config.SESSION_SECRET,
): LinkClaims | null {
  const bytes = Buffer.from(token, "base64url");
  if (bytes.length !== PAYLOAD_BYTES + SIGNATURE_BYTES) return null;
  const payload = bytes.subarray(0, PAYLOAD_BYTES);
  if (
    !crypto.timingSafeEqual(
      bytes.subarray(PAYLOAD_BYTES),
      signature(payload, secret),
    )
  ) {
    return null;
  }
  const kind = KINDS[payload[0]!];
  if (!kind) return null;
  const id = payload
    .subarray(1, 17)
    .toString("hex")
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/u, "$1-$2-$3-$4-$5");
  return { kind, id, place: payload[17]! };
}

/**
 * WhatsApp shows the domain of a button above the message, so the address is
 * the site's own where its Worker passes these on (whatsapp-links.js), which
 * it does when it answers short links. Elsewhere it is the API's.
 */
const trackedUrl = () =>
  config.SHORT_LINKS_RESOLVE_URL
    ? `${siteUrl()}${PATH}{{1}}`
    : `${apiBaseUrl()}${PATH}{{1}}`;

export const hasTrackedUrl = (url: string) => url.endsWith(`${PATH}{{1}}`);

/**
 * Writes the address of each tracked button. `keep`: a template Meta already
 * has keeps the address approved for it.
 */
export function withTrackedUrls(
  draft: WhatsAppTemplateDraft,
  keep: boolean,
): WhatsAppTemplateDraft {
  const write = (buttons: WhatsAppTemplateDraft["buttons"]) =>
    buttons.map((button) =>
      button.type === "url" && button.tracked
        ? keep && hasTrackedUrl(button.url)
          ? button
          : {
              ...button,
              url: trackedUrl(),
              sample: "example",
            }
        : button,
    );
  return {
    ...draft,
    buttons: write(draft.buttons),
    cards: draft.cards.map((card) => ({
      ...card,
      buttons: write(card.buttons),
    })),
  };
}
