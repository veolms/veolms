import type { LegalPageContent, LegalPageSlug } from "@veolms/contracts";
import { useQuery } from "@tanstack/react-query";

const PAGES: Record<
  LegalPageSlug,
  () => Promise<{ default: LegalPageContent }>
> = {
  terms: () => import("./terms"),
  privacy: () => import("./privacy"),
  policies: () => import("./policies"),
  "community-guidelines": () => import("./community-guidelines"),
  about: () => import("./about"),
  contact: () => import("./contact"),
  "delete-account": () => import("./delete-account"),
};

export const loadLegacyLegalPage = async (slug: LegalPageSlug) =>
  (await PAGES[slug]()).default;

/** The page's legacy text, unless the page was built with it. */
export function useLegacyLegalPage(
  slug: LegalPageSlug,
  { enabled, built }: { enabled: boolean; built?: LegalPageContent },
) {
  const query = useQuery({
    queryKey: ["legacy-legal-page", slug],
    queryFn: () => loadLegacyLegalPage(slug),
    enabled: enabled && !built,
    staleTime: Number.POSITIVE_INFINITY,
  });
  return enabled ? (built ?? query.data) : undefined;
}
