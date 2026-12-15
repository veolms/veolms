import { CertificateIcon as Certificate } from "@phosphor-icons/react/Certificate";
import { IdentificationCardIcon as IdentificationCard } from "@phosphor-icons/react/IdentificationCard";
import { LayoutIcon as Layout } from "@phosphor-icons/react/Layout";
import { PaletteIcon as Palette } from "@phosphor-icons/react/Palette";
import { ReceiptIcon as Receipt } from "@phosphor-icons/react/Receipt";
import { ScalesIcon as Scales } from "@phosphor-icons/react/Scales";
import { ShieldCheckIcon as ShieldCheck } from "@phosphor-icons/react/ShieldCheck";
import { SparkleIcon as Sparkle } from "@phosphor-icons/react/Sparkle";
import { TrendUpIcon as TrendUp } from "@phosphor-icons/react/TrendUp";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import type {
  MediaProcessingSection,
  PlatformTab,
} from "../routing/tabSessionState";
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
      id: "media",
      label: "Media processing",
      Icon: VideoCamera,
      tone: "blue",
    },
  ];

/** What each section takes (any one of the keys); a section shows only to its holders. */
export const PLATFORM_TAB_PERMISSIONS: Readonly<
  Record<PlatformTab, string | readonly string[]>
> = {
  home: "platform.homepage.update",
  appearance: "platform.settings.update",
  learning: "platform.settings.update",
  security: "platform.settings.update",
  general: "platform.branding.update",
  invoice: "platform.settings.update",
  certificates: "platform.settings.update",
  legal: "platform.settings.update",
  ai: "platform.settings.update",
  // The media worker's settings, profiles and workers; each section takes
  // its own keys (MEDIA_PROCESSING_SECTION_PERMISSIONS).
  media: ["platform.settings.read", "lesson.video.update"],
};

/**
 * What each Media processing section takes, with the keys the API asks for:
 * the site's processing settings are read with platform.settings.read
 * (saving takes .update); profiles and workers are read by that or by
 * whoever manages lesson videos. Changing profiles takes
 * platform.settings.update.
 */
export const MEDIA_PROCESSING_SECTION_PERMISSIONS: Readonly<
  Record<MediaProcessingSection, readonly string[]>
> = {
  settings: ["platform.settings.read"],
  profiles: ["platform.settings.read", "lesson.video.update"],
  workers: ["platform.settings.read", "lesson.video.update"],
};
