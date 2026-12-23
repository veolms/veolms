import {
  WHATSAPP_TEMPLATE_LIMITS as LIMITS,
  type WhatsAppButton,
  type WhatsAppButtonType,
  type WhatsAppTemplateKind,
} from "@veolms/contracts";

export interface ButtonChoice {
  id: string;
  group: "Quick reply" | "Call to action";
  label: string;
  note?: string;
  type: WhatsAppButtonType;
  optOut?: boolean;
  max?: number;
}

const CHOICES: readonly ButtonChoice[] = [
  {
    id: "opt_out",
    group: "Quick reply",
    label: "Marketing opt-out",
    note: "Recommended",
    type: "quick_reply",
    optOut: true,
    max: 1,
  },
  { id: "custom", group: "Quick reply", label: "Custom", type: "quick_reply" },
  {
    id: "url",
    group: "Call to action",
    label: "Visit website",
    note: `${LIMITS.urlButtons} maximum`,
    type: "url",
    max: LIMITS.urlButtons,
  },
  {
    id: "whatsapp_call",
    group: "Call to action",
    label: "Call on WhatsApp",
    note: "1",
    type: "whatsapp_call",
    max: LIMITS.whatsappCallButtons,
  },
  {
    id: "phone",
    group: "Call to action",
    label: "Call phone number",
    note: "1",
    type: "phone",
    max: LIMITS.phoneButtons,
  },
  {
    id: "copy_code",
    group: "Call to action",
    label: "Copy offer code",
    note: "1",
    type: "copy_code",
    max: LIMITS.copyCodeButtons,
  },
];

export const BUTTON_TYPE_LABELS: Record<WhatsAppButtonType, string> = {
  quick_reply: "Quick reply",
  url: "Visit website",
  phone: "Call phone number",
  whatsapp_call: "Call on WhatsApp",
  copy_code: "Copy offer code",
};

/** What can be added here, and why a choice can't be picked now. */
export function buttonChoices(
  buttons: readonly WhatsAppButton[],
  kind: WhatsAppTemplateKind,
  onCard: boolean,
) {
  const allowed: readonly WhatsAppButtonType[] = onCard
    ? ["quick_reply", "url", "phone"]
    : kind === "limited_time_offer"
      ? ["url", "copy_code"]
      : ["quick_reply", "url", "phone", "whatsapp_call", "copy_code"];
  const total = onCard ? LIMITS.cardButtonsMax : LIMITS.buttons;
  return CHOICES.filter(
    (choice) =>
      allowed.includes(choice.type) && !(onCard && choice.id === "opt_out"),
  ).map((choice) => {
    const used = buttons.filter((button) =>
      button.type !== choice.type
        ? false
        : choice.id === "opt_out"
          ? button.type === "quick_reply" && button.optOut
          : true,
    ).length;
    const reason =
      buttons.length >= total
        ? `${total} buttons at most`
        : choice.max !== undefined && used >= choice.max
          ? `${choice.max} at most, already added`
          : null;
    return { ...choice, reason };
  });
}
