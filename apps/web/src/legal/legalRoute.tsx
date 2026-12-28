import type {
  LEGAL_PAGE_LIMITS,
  LegalPageContent,
  LegalPageSlug,
} from "@veolms/contracts";
import { useMemo } from "react";
import { useRouteLoaderData } from "react-router";
import type { AcademyStaticPageData } from "../routes/academyStaticPageData";
import { legalDocumentFromPage } from "./legalMarkdown";
import { LegalPageLayout } from "./LegalPageLayout";
import { LEGAL_PAGES, type LegalPagePath } from "./legalPages";
import { useDocumentTitle } from "../routing/useDocumentTitle";
import { usePublicLegalPage } from "../services/legal-pages";
import { academyName, useBrand } from "../store/academyBrand";

/** The contract's limit, by type only: these public pages do not load zod. */
const TITLE_LIMIT: (typeof LEGAL_PAGE_LIMITS)["title"] = 120;

/** What a page says until an administrator saves its text. */
export function unpublishedPage(
  path: LegalPagePath,
  name: string,
): LegalPageContent {
  const { title } = LEGAL_PAGES.find((page) => page.path === path)!;
  // The name is plain text, not Markdown.
  const plainName = name.replace(/[\\`*_~#<>&|[\]]/gu, "\\$&");
  const fullTitle = `${title} · ${name}`;
  return {
    // A long academy name must not make a title that cannot be saved.
    title: fullTitle.length <= TITLE_LIMIT ? fullTitle : title,
    description: `${title} of ${name}.`,
    heading: title,
    effective: "",
    markdown: `${plainName} has not published this page yet.`,
  };
}

/** The page's saved text from the root loader's data, else that it has none. */
function pageContent(
  path: LegalPagePath,
  data: AcademyStaticPageData | null | undefined,
  name: string,
): LegalPageContent {
  const page = data?.legalPage;
  return page && `/${page.slug}` === path ? page : unpublishedPage(path, name);
}

interface MetaMatch {
  id: string;
  loaderData?: unknown;
}

/**
 * A legal page's route: the text an administrator saved for it (Platform →
 * Legal pages), which the build reads into the root loader's data so the
 * prerendered page and its head carry it.
 */
export function createLegalRoute(path: LegalPagePath) {
  const slug = path.slice(1) as LegalPageSlug;

  function meta({ matches }: { matches: readonly (MetaMatch | undefined)[] }) {
    const data = matches.find((match) => match?.id === "root")?.loaderData as
      AcademyStaticPageData | null | undefined;
    const page = pageContent(path, data, academyName());
    return [
      { title: page.title },
      { name: "description", content: page.description },
    ];
  }

  function LegalRoute() {
    const data = useRouteLoaderData("root") as
      AcademyStaticPageData | null | undefined;
    const { name } = useBrand();
    // The root data holds the text of the page opened first only, so a page
    // reached by a link asks for its own.
    const built = data?.legalPage?.slug === slug ? data.legalPage : null;
    const query = usePublicLegalPage(slug, { enabled: !built });
    const saved = built ?? query.data?.page;
    const { isPending, isError } = query;
    const page = useMemo(() => {
      if (saved) return saved;
      const page = unpublishedPage(path, name);
      if (isError) {
        page.markdown =
          "This page could not be loaded. Check your connection and reload it.";
      } else if (isPending) page.markdown = "Loading…";
      return page;
    }, [saved, name, isError, isPending]);
    useDocumentTitle(page.title);
    const document = useMemo(
      () => legalDocumentFromPage({ path }, page),
      [page],
    );
    return <LegalPageLayout document={document} />;
  }

  return { meta, LegalRoute };
}
