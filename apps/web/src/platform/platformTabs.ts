import { CertificateIcon as Certificate } from "@phosphor-icons/react/Certificate";
import { IdentificationCardIcon as IdentificationCard } from "@phosphor-icons/react/IdentificationCard";
import { LayoutIcon as Layout } from "@phosphor-icons/react/Layout";
import { PaletteIcon as Palette } from "@phosphor-icons/react/Palette";
import { ReceiptIcon as Receipt } from "@phosphor-icons/react/Receipt";
import { ScalesIcon as Scales } from "@phosphor-icons/react/Scales";
import { ShieldCheckIcon as ShieldCheck } from "@phosphor-icons/react/ShieldCheck";
import { SparkleIcon as Sparkle } from "@phosphor-icons/react/Sparkle";
import { TrendUpIcon as TrendUp } from "@phosphor-icons/react/TrendUp";
import { WebhooksLogoIcon as WebhooksLogo } from "@phosphor-icons/react/WebhooksLogo";
import type { PlatformTab } from "../routing/tabSessionState";
import type { PageTabDefinition } from "../settings/settingsTabs";

/** The Platform page's sections, in the order its tab row shows them. */
export const PLATFORM_TAB_DEFINITIONS: readonly PageTabDefinition<PlatformTab>[] =
  [
    { id: "home", label: "Home page", Icon: Layout, tone: "blue" },
    { id: "appearance", label: "Appearance", Icon: Palette, tone: "orange" },
    { id: "learning", label: "Learning", Icon: TrendUp, tone: "green" },
    { id: "security", label: "Security", Icon: ShieldCheck, tone: "cyan" },
    {
      id: "general",
      label: "General",
      Icon: IdentificationCard,
      tone: "violet",
    },
    { id: "invoice", label: "Invoice", Icon: Receipt, tone: "green" },
    {
      id: "certificates",
      label: "Certificates",
      Icon: Certificate,
      tone: "gold",
    },
    { id: "legal", label: "Legal pages", Icon: Scales, tone: "cyan" },
    { id: "ai", label: "AI", Icon: Sparkle, tone: "rose" },
    {
      id: "webhooks",
      label: "Webhooks",
      Icon: WebhooksLogo,
      tone: "blue",
    },
  ];

/** What changing each section takes; a section shows only to its holders. */
export const PLATFORM_TAB_PERMISSIONS: Readonly<Record<PlatformTab, string>> = {
  home: "platform.homepage.update",
  appearance: "platform.settings.update",
  learning: "platform.settings.update",
  security: "platform.settings.update",
  general: "platform.branding.update",
  invoice: "platform.settings.update",
  certificates: "platform.settings.update",
  legal: "platform.settings.update",
  ai: "platform.settings.update",
  webhooks: "webhook.manage",
};
