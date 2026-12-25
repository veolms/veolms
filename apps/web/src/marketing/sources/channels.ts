import type { Icon } from "@phosphor-icons/react";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { FacebookLogoIcon as FacebookLogo } from "@phosphor-icons/react/FacebookLogo";
import { InstagramLogoIcon as InstagramLogo } from "@phosphor-icons/react/InstagramLogo";
import { LinkedinLogoIcon as LinkedinLogo } from "@phosphor-icons/react/LinkedinLogo";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { QuestionIcon as Question } from "@phosphor-icons/react/Question";
import { ShareNetworkIcon as ShareNetwork } from "@phosphor-icons/react/ShareNetwork";
import { TelegramLogoIcon as TelegramLogo } from "@phosphor-icons/react/TelegramLogo";
import { WhatsappLogoIcon as WhatsappLogo } from "@phosphor-icons/react/WhatsappLogo";
import { XLogoIcon as XLogo } from "@phosphor-icons/react/XLogo";
import { YoutubeLogoIcon as YoutubeLogo } from "@phosphor-icons/react/YoutubeLogo";
import type { ShortLink, VisitChannel } from "@veolms/contracts";

/** Every place a visitor comes from, as staff read it. */
export const CHANNEL_LOOKS: Record<
  VisitChannel,
  { label: string; Icon: Icon }
> = {
  whatsapp: { label: "WhatsApp", Icon: WhatsappLogo },
  email: { label: "Email", Icon: EnvelopeSimple },
  youtube: { label: "YouTube", Icon: YoutubeLogo },
  instagram: { label: "Instagram", Icon: InstagramLogo },
  facebook: { label: "Facebook", Icon: FacebookLogo },
  telegram: { label: "Telegram", Icon: TelegramLogo },
  linkedin: { label: "LinkedIn", Icon: LinkedinLogo },
  x: { label: "X", Icon: XLogo },
  search: { label: "Search", Icon: MagnifyingGlass },
  other: { label: "Other", Icon: ShareNetwork },
  direct: { label: "Direct or unknown", Icon: Question },
};

export type LinkChannel = NonNullable<ShortLink["channel"]>;

/** The UTM medium a link gets when none is typed (the API's own words). */
export const CHANNEL_MEDIUMS: Record<LinkChannel, string> = {
  whatsapp: "message",
  email: "email",
  youtube: "video",
  instagram: "social",
  facebook: "social",
  telegram: "social",
  linkedin: "social",
  x: "social",
  search: "organic",
  other: "referral",
};

/** Where a link can be shared, in the order the form offers them. */
export const LINK_CHANNELS = [
  "youtube",
  "whatsapp",
  "email",
  "instagram",
  "telegram",
  "facebook",
  "linkedin",
  "x",
  "other",
] as const satisfies readonly LinkChannel[];
