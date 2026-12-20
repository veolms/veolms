import {
  getStaticRouteDescriptor,
  normalizeNavigationPath,
} from "../routing/routeDescriptors";

export interface LearningBackgroundSurface {
  courseSlug?: string;
  discussionTab?: string;
  page: string;
  pathname: string;
  section?: string;
  settingsTab?: string;
  platformTab?: string;
  analyticsTab?: string;
}

/**
 * Describes the page behind the player so the shell can draw it while the
 * player shrinks. A page whose address cannot be resolved without a router
 * match gets no preview rather than the preview of a different page.
 */
export const resolveLearningBackgroundSurface = (
  returnPath: string,
): LearningBackgroundSurface | null => {
  try {
    const url = new URL(returnPath, "https://procodrr.local");
    const pathname = normalizeNavigationPath(url.pathname);
    const overviewMatch = /^\/courses\/([^/]+)\/overview$/.exec(pathname);
    if (overviewMatch?.[1]) {
      return {
        courseSlug: decodeURIComponent(overviewMatch[1]),
        page: "course-overview",
        pathname,
        section: "Courses",
      };
    }
    const descriptor = getStaticRouteDescriptor(pathname);
    if (descriptor?.kind !== "shell") return null;
    // A plugin page (the chat, tasks, practice) is drawn by the router's own
    // outlet, which behind a lesson is the lesson page again: a second, empty
    // player flashed in black over the page the minimize was heading for.
    if (descriptor.page === "extension") return null;
    return {
      discussionTab: descriptor.discussionTab,
      page: descriptor.page,
      pathname,
      section:
        descriptor.section ??
        (descriptor.page === "courses" ? "Courses" : undefined),
      settingsTab: descriptor.settingsTab,
      platformTab: descriptor.platformTab,
      analyticsTab: descriptor.analyticsTab,
    };
  } catch {
    return null;
  }
};
