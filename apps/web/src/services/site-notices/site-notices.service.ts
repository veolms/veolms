import type { SiteNoticeSurface, SiteNoticesResponse } from "@veolms/contracts";
import { api } from "../../lib/api-client";

export const siteNoticesService = {
  /** The banners to show now on a surface (none on a self-hosted install). */
  list(surface: SiteNoticeSurface): Promise<SiteNoticesResponse> {
    return api.get<SiteNoticesResponse>(`/site-notices?surface=${surface}`);
  },
};
