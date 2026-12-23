import {
  WHATSAPP_TEMPLATE_LIMITS as LIMITS,
  type WhatsAppButton,
  type WhatsAppButtonType,
  type WhatsAppTemplateKind,
} from "@veolms/contracts";
import { ArrowBendUpLeftIcon as Reply } from "@phosphor-icons/react/ArrowBendUpLeft";
import { ArrowSquareOutIcon as Link } from "@phosphor-icons/react/ArrowSquareOut";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { PhoneIcon as Phone } from "@phosphor-icons/react/Phone";
import { ProhibitIcon as Stop } from "@phosphor-icons/react/Prohibit";
import { WhatsappLogoIcon as WhatsApp } from "@phosphor-icons/react/WhatsappLogo";
import type { Icon } from "@phosphor-icons/react";

export interface ButtonChoice {
  id: string;
  label: string;
  icon: Icon;
  note?: string;
  type: WhatsAppButtonType;
  optOut?: boolean;
  max?: number;
}

/** What can be added, in Meta's order. */
const CHOICES: readonly ButtonChoice[] = [
  { id: "custom", label: "Custom", icon: Reply, type: "quick_reply" },
  {
    id: "opt_out",
    label: "Marketing opt-out",
    icon: Stop,
    note: "Recommended",
    type: "quick_reply",
    optOut: true,
    max: 1,
  },
  {
    id: "url",
    label: "Visit website",
    icon: Link,
    type: "url",
    max: LIMITS.urlButtons,
  },
  {
    id: "whatsapp_call",
    label: "Call on WhatsApp",
    icon: WhatsApp,
    type: "whatsapp_call",
    max: LIMITS.whatsappCallButtons,
  },
  {
    id: "phone",
    label: "Call phone number",
    icon: Phone,
    type: "phone",
    max: LIMITS.phoneButtons,
  },
  {
    id: "copy_code",
    label: "Copy offer code",
    icon: Copy,
    type: "copy_code",
    max: LIMITS.copyCodeButtons,
  },
];

const isOptOut = (button: WhatsAppButton) =>
  button.type === "quick_reply" && Boolean(button.optOut);

export const choiceIdOf = (button: WhatsAppButton) =>
  isOptOut(button)
    ? "opt_out"
    : button.type === "quick_reply"
      ? "custom"
      : button.type;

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
      choice.id === "custom"
        ? button.type === "quick_reply"
        : choiceIdOf(button) === choice.id,
    ).length;
    const full = choice.max !== undefined && used >= choice.max;
    const reason =
      buttons.length >= total
        ? `${total} buttons at most`
        : full
          ? `${choice.max} at most`
          : null;
    return { ...choice, full, reason };
  });
}
