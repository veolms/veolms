import { useOutletContext } from "react-router";

import type { SidebarPreferences } from "../settings/settingsPreferences";

/**
 * What the shell hands a page that renders its own route inside it (Help and
 * feedback): the same back action Settings and the other shell pages get.
 */
export interface ExtensionPageOutletContext {
  /** Set when the page is not a sidebar entry, so it shows a back button. */
  onNavigateBack: (() => void) | undefined;
  /** The menu's icon colours, for a heading that wears its page's icon. */
  sidebarPreferences?: SidebarPreferences | null;
  /** Closes the small player, also a lesson carried over from its own page. */
  onCloseMiniPlayer?: () => void;
}

export function useExtensionPageBack(): (() => void) | undefined {
  return useOutletContext<ExtensionPageOutletContext | undefined>()
    ?.onNavigateBack;
}

export function useExtensionPageSidebarPreferences() {
  return useOutletContext<ExtensionPageOutletContext | undefined>()
    ?.sidebarPreferences;
}

export function useExtensionPageMiniPlayerClose() {
  return useOutletContext<ExtensionPageOutletContext | undefined>()
    ?.onCloseMiniPlayer;
}
