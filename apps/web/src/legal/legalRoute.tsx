import type { LegalPage } from "@veolms/contracts";
import type { PublicAcademyBrand } from "@veolms/contracts/platform-settings-defaults";
import { useMemo } from "react";
import { useRouteLoaderData } from "react-router";
import type { AcademyStaticPageData } from "../routes/academyStaticPageData";
import type { LegalDocument } from "./legalDocument";
import { legalDocumentFromPage } from "./legalMarkdown";
import { LegalPageLayout } from "./LegalPageLayout";
import { LEGAL_PAGES } from "./legalPages";
import { academyBrand, useBrand } from "../store/academyBrand";

/** The page's saved text from the root loader's data, when it is this page's. */
function savedPage(
  builtIn: LegalDocument,
  data: AcademyStaticPageData | null | undefined,
): LegalPage | undefined {
  const page = data?.legalPage;
  return page && `/${page.slug}` === builtIn.path ? page : undefined;
}

/**
 * The built-in documents state one company's facts, so every other academy
 * sees that the page is not written until it saves its own.
 */
export function defaultDocument(
  builtIn: LegalDocument,
  { name, originalBrand }: PublicAcademyBrand,
): LegalDocument {
  if (originalBrand) return builtIn;
  const title =
    LEGAL_PAGES.find(({ path }) => path === builtIn.path)?.title ??
    builtIn.heading;
  return {
    path: builtIn.path,
    title: `${title} · ${name}`,
    description: `${title} of ${name}.`,
    heading: title,
    intro: <p>{name} has not published this page yet.</p>,
    sections: [],
    body: null,
  };
}

function resolveDocument(
  builtIn: LegalDocument,
  data: AcademyStaticPageData | null | undefined,
  brand: PublicAcademyBrand,
) {
  const page = savedPage(builtIn, data);
  const fallback = defaultDocument(builtIn, brand);
  return page ? legalDocumentFromPage(fallback, page) : fallback;
}

interface MetaMatch {
  id: string;
  loaderData?: unknown;
}

/**
 * A legal page's route: its built-in document, or the text an administrator
 * saved for it (Platform → Legal pages), which the build reads into the
 * root loader's data so the prerendered page and its head carry it.
 */
export function createLegalRoute(builtIn: LegalDocument) {
  function meta({ matches }: { matches: readonly (MetaMatch | undefined)[] }) {
    const data = matches.find((match) => match?.id === "root")?.loaderData as
      AcademyStaticPageData | null | undefined;
    const page =
      savedPage(builtIn, data) ?? defaultDocument(builtIn, academyBrand());
    return [
      { title: page.title },
      { name: "description", content: page.description },
    ];
  }

  function LegalRoute() {
    const data = useRouteLoaderData("root") as
      AcademyStaticPageData | null | undefined;
    const brand = useBrand();
    const document = useMemo(
      () => resolveDocument(builtIn, data, brand),
      [data, brand],
    );
    return <LegalPageLayout document={document} />;
  }

  return { meta, LegalRoute };
}
