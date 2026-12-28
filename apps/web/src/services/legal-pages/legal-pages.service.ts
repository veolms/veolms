import type {
  LegalPageChangeResponse,
  LegalPageSlug,
  LegalPagesResponse,
  PublicLegalPageResponse,
  SaveLegalPageRequest,
} from "@veolms/contracts";
import { api } from "../../lib/api-client";

export const legalPagesService = {
  /** One page as visitors read it; `page` is null while none is saved. */
  getPublicPage(slug: LegalPageSlug): Promise<PublicLegalPageResponse> {
    return api.get<PublicLegalPageResponse>(`/legal-pages/${slug}`);
  },
  /** Every legal page with saved text (administrators only). */
  listPages(): Promise<LegalPagesResponse> {
    return api.get<LegalPagesResponse>("/platform/legal-pages");
  },
  savePage(
    slug: LegalPageSlug,
    content: SaveLegalPageRequest,
  ): Promise<LegalPageChangeResponse> {
    return api.put<LegalPageChangeResponse>(
      `/platform/legal-pages/${slug}`,
      content,
    );
  },
  /** Removes the saved text, so the page shows its built-in text again. */
  resetPage(slug: LegalPageSlug): Promise<LegalPageChangeResponse> {
    return api.delete<LegalPageChangeResponse>(`/platform/legal-pages/${slug}`);
  },
};
