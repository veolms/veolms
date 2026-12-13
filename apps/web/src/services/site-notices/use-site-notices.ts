import { useQuery } from "@tanstack/react-query";
import type { SiteNoticeSurface, SiteNoticesResponse } from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { siteNoticesService } from "./site-notices.service";

export const siteNoticesKeys = {
  all: ["site-notices"] as const,
  surface: (surface: SiteNoticeSurface) =>
    [...siteNoticesKeys.all, surface] as const,
};

/**
 * The notices for a surface, read again every minute so a scheduled one
 * appears and ends on time. A failure shows nothing rather than an error.
 */
export function useSiteNotices(surface: SiteNoticeSurface, enabled = true) {
  return useQuery<SiteNoticesResponse, ApiError>({
    queryKey: siteNoticesKeys.surface(surface),
    queryFn: () => siteNoticesService.list(surface),
    enabled,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}
