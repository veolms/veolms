import type {
  WhatsAppTemplateCategory,
  WhatsAppTemplateDraft,
  WhatsAppTemplateKind,
} from "@veolms/contracts";
import { BellIcon as Bell } from "@phosphor-icons/react/Bell";
import { KeyIcon as Key } from "@phosphor-icons/react/Key";
import { MegaphoneIcon as Megaphone } from "@phosphor-icons/react/Megaphone";

import { blankDraft } from "./templateDraft";

export const CATEGORY_ICONS = {
  marketing: Megaphone,
  utility: Bell,
  authentication: Key,
} as const;

/** Where the types we can't make are made; opens on the signed-in account. */
export const WHATSAPP_MANAGER_URL =
  "https://business.facebook.com/latest/whatsapp_manager/message_templates";

export interface TemplateType {
  id: string;
  /** Missing for a type that is made in WhatsApp Manager only. */
  kind?: WhatsAppTemplateKind;
  /** What Meta needs set up before a template of this type. */
  needs?: string;
  label: string;
  line: string;
  goodFor: string;
  areas: string;
  /** What the preview shows for it. */
  example: Partial<WhatsAppTemplateDraft>;
}

/** Our own drawing for the preview: a lesson playing beside its code. */
const picture = (from: string, to: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><path fill="url(#g)" d="M0 0h320v180H0z"/><circle cx="286" cy="22" r="58" fill="#fff" opacity=".1"/><circle cx="24" cy="168" r="70" fill="#fff" opacity=".08"/><rect x="74" y="34" width="172" height="104" rx="10" fill="#10182b"/><rect x="58" y="138" width="204" height="10" rx="5" fill="#fff" opacity=".9"/><g stroke-width="6" stroke-linecap="round"><path stroke="#7dd3fc" d="M92 58h34"/><path stroke="#fff" opacity=".7" d="M136 58h22"/><path stroke="#fca5a5" d="M102 76h22"/><path stroke="#fff" opacity=".7" d="M134 76h34"/><path stroke="#86efac" d="M102 94h40"/><path stroke="#fff" opacity=".7" d="M92 112h26"/></g><circle cx="206" cy="86" r="21" fill="#fff"/><path fill="${from}" d="m200 75 17 11-17 11z"/></svg>`,
  )}`;

const image = (from: string, to: string) => ({
  type: "image" as const,
  mediaId: "",
  url: picture(from, to),
  contentType: "image/svg+xml",
  fileName: "",
});
const VIOLET = image("#7c3aed", "#db2777");
const website = (text: string) => ({
  type: "url" as const,
  text,
  url: "https://example.com",
});

const CALLING: TemplateType = {
  id: "calling",
  needs: "calling turned on for your number",
  label: "Calling permissions request",
  line: "Ask if you can call on WhatsApp.",
  goodFor: "When you wish to call your student",
  areas: "Header, body, footer",
  example: {
    body: "We would like to call you about your course. Can we call you on WhatsApp?",
    buttons: [{ type: "quick_reply", text: "Choose preference" }],
  },
};

const orderDetails = (goodFor: string): TemplateType => ({
  id: "order_details",
  needs: "a payment setup for your number",
  label: "Order details",
  line: "A message students can pay from.",
  goodFor,
  areas: "Header, body, footer",
  example: {
    header: { type: "text", text: "Your order is ready" },
    body: "Web Development course\nTotal: ₹2,999\n\nReview your order and pay here.",
    buttons: [website("Review and pay")],
  },
});

/** Every type Meta offers, in Meta's order, with Meta's notes. */
export const TEMPLATE_TYPES: Record<
  WhatsAppTemplateCategory,
  readonly TemplateType[]
> = {
  marketing: [
    {
      id: "standard",
      kind: "standard",
      label: "Default",
      line: "Media, text and buttons for offers and news.",
      goodFor:
        "Welcome messages, promotions, offers, coupons, newsletters, announcements",
      areas: "Media, header, body, footer, button",
      example: {
        header: VIOLET,
        body: "Our biggest sale of the year is here! 🎉\n\nGet 20% off every course this week. Use the code below when you pay.",
        buttons: [
          website("View courses"),
          { type: "copy_code", sample: "SAVE20" },
        ],
      },
    },
    {
      id: "catalogue",
      needs: "a product catalogue connected to your account",
      label: "Catalogue",
      line: "Show products from your catalogue.",
      goodFor:
        "Product/service discovery, sales, offers, targeted marketing, personalised shopping",
      areas: "Connect a catalogue, body",
      example: {
        header: VIOLET,
        body: "New courses are here. Browse the full list and pick your next one.",
        buttons: [website("View catalogue")],
      },
    },
    {
      id: "flows",
      needs: "a flow made in your account",
      label: "Flows",
      line: "A form for sign-ups, interests or surveys.",
      goodFor: "Sign-ups, promotions, surveys, appointments",
      areas: "Form, body, button",
      example: {
        body: "What would you like to learn next? Answer three short questions and we will suggest a course.",
        buttons: [website("Start")],
      },
    },
    orderDetails("Basket abandonment"),
    CALLING,
    {
      id: "carousel",
      kind: "carousel",
      label: "Carousel",
      line: "One message with up to 10 cards to swipe.",
      goodFor:
        "Showcasing multiple products or offers, driving discovery with visual content, increasing engagement with interactive cards",
      areas: "Media, body, button",
      example: {
        body: "Hey there! New courses just landed. Swipe to see them.",
        cards: [
          {
            header: VIOLET,
            body: "Web Development. 10% off this week.",
            buttons: [website("View course")],
          },
          {
            header: image("#0369a1", "#0d9488"),
            body: "Node.js from the start.",
            buttons: [website("View course")],
          },
        ],
      },
    },
    {
      id: "limited_time_offer",
      kind: "limited_time_offer",
      label: "Limited-time offer",
      line: "A code to copy and a countdown.",
      goodFor: "Festival sales, launch prices, last-day reminders",
      areas: "Media, offer heading, body, offer code, button",
      example: {
        header: VIOLET,
        offer: { text: "Offer ends soon", hasExpiration: true },
        body: "Web Development is at its lowest price for one day only.",
        buttons: [
          { type: "copy_code", sample: "SAVE20" },
          website("Get the course"),
        ],
      },
    },
  ],
  utility: [
    {
      id: "standard",
      kind: "standard",
      label: "Default",
      line: "About an order or account a student has.",
      goodFor:
        "Order confirmations, account update, receipts, appointment reminders, billing",
      areas: "Media, header, body, footer, button",
      example: {
        body: "Good news! Your course Web Development is ready.\n\nYou can start the first lesson from the link below.",
        buttons: [website("Open course")],
      },
    },
    {
      id: "flows",
      needs: "a flow made in your account",
      label: "Flows",
      line: "A form for feedback or reminders.",
      goodFor: "Customer support, surveys",
      areas: "Form, body, button",
      example: {
        body: "You finished Web Development. How was it? Tell us in one minute.",
        buttons: [website("Give feedback")],
      },
    },
    {
      id: "order_status",
      needs: "a payment setup for your number",
      label: "Order status",
      line: "The progress of an order.",
      goodFor: "Order confirmation, order status, delivery status",
      areas: "Body, footer",
      example: {
        body: "Your order for Web Development is confirmed. Thank you!",
      },
    },
    orderDetails(
      "Payment/invoice reminders, billing information, product availability, basket abandonment",
    ),
    CALLING,
  ],
  authentication: [
    {
      id: "one_time_passcode",
      kind: "one_time_passcode",
      label: "One-time passcode",
      line: "A code to sign in or confirm.",
      goodFor:
        "One-time password, account recovery code, account verification, integrity challenges",
      areas: "Code delivery method",
      example: {
        authentication: {
          securityRecommendation: true,
          codeExpirationMinutes: null,
          buttonText: "Copy code",
        },
      },
    },
  ],
};

export function exampleDraft(
  category: WhatsAppTemplateCategory,
  type: TemplateType,
): WhatsAppTemplateDraft {
  return {
    ...blankDraft(),
    category,
    kind: type.kind ?? "standard",
    ...type.example,
  };
}
