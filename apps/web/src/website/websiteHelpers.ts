import type { SiteCourseCard, SitePageSummary } from "@veolms/contracts";
import type { SiteRenderContext } from "@veolms/site-render";
import { getCourseThumbnailCdnUrl } from "../courses/courseMedia";
import { getApiRequestUrl } from "../lib/api-client";

export const WEBSITE_PATH = "/website";

/** Where a new page is started, from a template or blank. */
export const WEBSITE_NEW_PATH = `${WEBSITE_PATH}/new`;

export const websitePagePath = (pageId: string) =>
  `${WEBSITE_PATH}/pages/${pageId}`;

/** A font file the site's pages use, served by the API. */
export function siteFontUrl(file: string): string {
  return getApiRequestUrl(`/site/fonts/${encodeURIComponent(file)}`);
}

/** The live page's full address, served by the API for now. */
export function livePageUrl(page: Pick<SitePageSummary, "livePath">) {
  return page.livePath ? getApiRequestUrl(page.livePath) : null;
}

export function pageStatusLabel(status: SitePageSummary["status"]): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "published":
      return "Live";
    case "changed":
      return "Live, with changes";
  }
}

export function pageStatusClass(status: SitePageSummary["status"]): string {
  switch (status) {
    case "published":
      return "bg-emerald-500/12 text-emerald-500 border border-emerald-500/20";
    case "changed":
      return "bg-(--accent)/12 text-(--accent) border border-(--accent)/20";
    case "draft":
      return "bg-(--canvas) text-(--muted) border border-[color-mix(in_srgb,var(--text)_12%,transparent)]";
  }
}

/** `My Diwali offer!` becomes `my-diwali-offer`. */
export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/gu, "")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 60)
    .replace(/-+$/u, "");
}

export function formatWhen(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

/**
 * The editor's render context: the same shape the API builds at publish,
 * from what the editor fetched, so the preview matches the live page.
 */
export function editorRenderContext(input: {
  academyName: string;
  courses: readonly SiteCourseCard[];
  pages: ReadonlyArray<{ id: string; slug: string }>;
}): SiteRenderContext {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return {
    mode: "editor",
    academyName: input.academyName,
    year: new Date().getFullYear(),
    courses: new Map(input.courses.map((course) => [course.id, course])),
    latestCourses: input.courses,
    pageSlugs: new Map(input.pages.map((page) => [page.id, page.slug])),
    fontUrl: siteFontUrl,
    sampleUrl: (file) =>
      getApiRequestUrl(`/site/samples/${encodeURIComponent(file)}`),
    // The same CDN copies the live page offers.
    imageUrl: (assetId, width) =>
      getCourseThumbnailCdnUrl(assetId, width) ?? null,
    urls: {
      course: (slug) => `${origin}/courses/${encodeURIComponent(slug)}`,
      page: (slug) => `./${encodeURIComponent(slug)}`,
      catalog: `${origin}/courses`,
      legal: (slug) => `${origin}/${slug}`,
    },
  };
}
