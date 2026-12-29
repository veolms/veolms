import type { LegalPageSlug } from "@veolms/contracts";
import type { LegalPageDefault } from "@veolms/contracts/legal-page-defaults/fill";
import { useMemo } from "react";
import { useRouteLoaderData } from "react-router";
import type { AcademyStaticPageData } from "../routes/academyStaticPageData";
import { legalDocumentFromPage } from "./legalMarkdown";
import { LegalPageLayout } from "./LegalPageLayout";
import type { LegalPagePath } from "./legalPages";
import { useDocumentTitle } from "../routing/useDocumentTitle";
import { usePublicLegalPage } from "../services/legal-pages";
import { useLegacyLegalPage } from "../legacy-brand/legal";
import { academyBrand, useBrand } from "../store/academyBrand";

interface MetaMatch {
  id: string;
  loaderData?: unknown;
}

/**
 * A legal page's route: the text an administrator saved for it (Platform →
 * Legal pages), which the build reads into the root loader's data so the
 * prerendered page and its head carry it. Without one, `defaultText`.
 */
export function createLegalRoute(
  path: LegalPagePath,
  defaultText: LegalPageDefault,
) {
  const slug = path.slice(1) as LegalPageSlug;

  const builtLegacyText = (data: AcademyStaticPageData | null | undefined) =>
    data?.defaultLegalPage === slug ? data.legacyLegalPage : undefined;

  function meta({ matches }: { matches: readonly (MetaMatch | undefined)[] }) {
    const data = matches.find((match) => match?.id === "root")?.loaderData as
      AcademyStaticPageData | null | undefined;
    const brand = academyBrand();
    const page =
      data?.legalPage?.slug === slug
        ? data.legalPage
        : ((brand.legacy && builtLegacyText(data)) ?? defaultText(brand));
    return [
      { title: page.title },
      { name: "description", content: page.description },
    ];
  }

  function LegalRoute() {
    const data = useRouteLoaderData("root") as
      AcademyStaticPageData | null | undefined;
    const brand = useBrand();
    // The root data holds the text of the page opened first only, so a page
    // reached by a link asks for its own.
    const built = data?.legalPage?.slug === slug ? data.legalPage : null;
    const query = usePublicLegalPage(slug, { enabled: !built });
    const saved = built ?? query.data?.page;
    const { isError } = query;
    // The build, or the API now, says that no text is saved. Until one does,
    // the default is not shown: it could be taken for the academy's own text.
    const usesDefault = data?.defaultLegalPage === slug || query.isSuccess;
    const legacyText = useLegacyLegalPage(slug, {
      enabled: Boolean(brand.legacy) && !saved,
      built: builtLegacyText(data),
    });
    const page = useMemo(() => {
      if (saved) return saved;
      const page = legacyText ?? defaultText(brand);
      if (usesDefault && (legacyText || !brand.legacy)) return page;
      return {
        ...page,
        markdown: isError
          ? "This page could not be loaded. Check your connection and reload it."
          : "Loading…",
      };
    }, [saved, brand, legacyText, usesDefault, isError]);
    useDocumentTitle(page.title);
    const document = useMemo(
      () => legalDocumentFromPage({ path }, page),
      [page],
    );
    const layout = <LegalPageLayout document={document} />;
    // An address in the legacy pages had no space of its own under it.
    return page === legacyText ? (
      <div className="contents [&_p:has(>br)]:mb-0">{layout}</div>
    ) : (
      layout
    );
  }

  return { meta, LegalRoute };
}
