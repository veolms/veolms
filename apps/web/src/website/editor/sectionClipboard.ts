import { siteDraftSectionSchema, type SiteSection } from "@veolms/contracts";

/**
 * A copied section travels as plain text (so it can go between pages and
 * tabs, through the system clipboard), marked with this key so pasting
 * ordinary text never adds a section.
 */
export const SECTION_CLIPBOARD_KEY = "veolmsSiteSection";

/** The section in copied text, checked like any saved one; or null. */
export function sectionFromClipboard(text: string): SiteSection | null {
  if (!text.includes(SECTION_CLIPBOARD_KEY)) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) return null;
    const checked = siteDraftSectionSchema.safeParse(
      (parsed as Record<string, unknown>)[SECTION_CLIPBOARD_KEY],
    );
    return checked.success ? (checked.data as SiteSection) : null;
  } catch {
    return null;
  }
}
