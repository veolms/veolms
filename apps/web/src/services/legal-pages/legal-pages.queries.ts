import { useQuery } from "@tanstack/react-query";
import type {
  LegalPageSlug,
  LegalPagesResponse,
  PublicLegalPageResponse,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { legalPagesKeys } from "./legal-pages.keys";
import { legalPagesService } from "./legal-pages.service";

/** The legal pages with saved text, for Platform → Legal pages. */
export function useLegalPages() {
  return useQuery<LegalPagesResponse, ApiError>({
    queryKey: legalPagesKeys.list(),
    queryFn: () => legalPagesService.listPages(),
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

/** A legal page's text for its visitors, where the page was not built with it. */
export function usePublicLegalPage(
  slug: LegalPageSlug,
  { enabled }: { enabled: boolean },
) {
  return useQuery<PublicLegalPageResponse, ApiError>({
    queryKey: legalPagesKeys.page(slug),
    queryFn: () => legalPagesService.getPublicPage(slug),
    enabled,
  });
}
