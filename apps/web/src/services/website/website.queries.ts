import { useQuery } from "@tanstack/react-query";
import { websiteKeys } from "./website.keys";
import { websiteService } from "./website.service";

export function useWebsiteOverview() {
  return useQuery({
    queryKey: websiteKeys.overview(),
    queryFn: () => websiteService.overview(),
  });
}

export function useWebsitePage(id: string) {
  return useQuery({
    queryKey: websiteKeys.page(id),
    queryFn: () => websiteService.page(id),
    // The editor holds its own copy while editing and puts each saved
    // draft back in the cache, so a page opened again shows the newest
    // draft. It is read fresh when nothing is cached.
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });
}

/** Recently deleted pages, read when that list is opened. */
export function useDeletedWebsitePages(enabled: boolean) {
  return useQuery({
    queryKey: websiteKeys.deleted(),
    queryFn: () => websiteService.deletedPages(),
    enabled,
  });
}

/** Published courses for course grids and the course picker. */
export function useWebsiteCourseCards() {
  return useQuery({
    queryKey: websiteKeys.courseCards(),
    queryFn: () => websiteService.courseCards(),
    staleTime: 60_000,
  });
}
