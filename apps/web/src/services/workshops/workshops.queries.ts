import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import type {
  WorkshopStandingsResponse,
  WorkshopCourseSectionsResponse,
  WorkshopRegistrantsResponse,
  WorkshopHomeList,
  WorkshopAdmin,
  WorkshopAdminListResponse,
  WorkshopAdminTab,
  WorkshopTimelineQuery,
  WorkshopTimelineResponse,
  WorkshopPublishCheck,
  WorkshopPublic,
  WorkshopPublicListResponse,
  WorkshopViewer,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { workshopKeys, workshopPublicKeys } from "./workshops.keys";
import { workshopsPublicService, workshopsService } from "./workshops.service";

/**
 * How often the page should refresh so the Join button appears on time:
 * every 30 s from an hour before a session until it ends, otherwise never.
 */
export function workshopRefetchInterval(
  sessions: { startsAt: string; endsAt: string }[],
  now = Date.now(),
): number | false {
  const HOUR = 60 * 60_000;
  const near = sessions.some((session) => {
    const starts = new Date(session.startsAt).getTime();
    const ends = new Date(session.endsAt).getTime();
    return now >= starts - HOUR && now <= ends;
  });
  return near ? 30_000 : false;
}

export function useWorkshopsAdminList(options: {
  tab: WorkshopAdminTab;
  search?: string;
  enabled?: boolean;
}) {
  const search = options.search?.trim() || undefined;
  return useQuery<WorkshopAdminListResponse, ApiError>({
    queryKey: workshopKeys.adminList({
      tab: options.tab,
      ...(search ? { search } : {}),
    }),
    queryFn: () =>
      workshopsService.listAdmin({
        tab: options.tab,
        ...(search ? { search } : {}),
      }),
    enabled: options.enabled ?? true,
    staleTime: 30 * 1000,
    // Switching tabs keeps the old rows on screen until the new ones arrive.
    placeholderData: keepPreviousData,
  });
}

/** The staff Live page's list: what is ahead, or what is earlier. */
export function useWorkshopTimeline({
  kind,
  part,
  search = "",
  enabled = true,
}: Pick<WorkshopTimelineQuery, "kind" | "part"> & {
  search?: string;
  enabled?: boolean;
}) {
  const filters = { kind, part, ...(search ? { search } : {}) };
  return useInfiniteQuery<
    WorkshopTimelineResponse,
    ApiError,
    { pages: WorkshopTimelineResponse[] },
    readonly unknown[],
    number
  >({
    queryKey: workshopKeys.timeline(filters),
    queryFn: ({ pageParam }) =>
      workshopsService.timeline({ ...filters, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextOffset ?? undefined,
    enabled,
    staleTime: 30_000,
    // Colleagues plan, start and end things while the page stands open.
    refetchInterval: 60_000,
    // Typing in the search keeps the rows on screen; the other kind's rows
    // never stand under this one's name.
    placeholderData: (previous, query) =>
      (query?.queryKey.at(-1) as typeof filters | undefined)?.kind === kind
        ? previous
        : undefined,
  });
}

export function useWorkshopAdmin(
  workshopId: string | null | undefined,
  options?: { refetchOnMount?: "always" },
) {
  return useQuery<WorkshopAdmin, ApiError>({
    refetchOnMount: options?.refetchOnMount ?? true,
    queryKey: workshopKeys.adminDetail(workshopId ?? ""),
    queryFn: () => workshopsService.getAdmin(workshopId!),
    enabled: Boolean(workshopId),
  });
}

export function useWorkshopPublishCheck(
  workshopId: string | null | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery<WorkshopPublishCheck, ApiError>({
    queryKey: workshopKeys.publishCheck(workshopId ?? ""),
    queryFn: () => workshopsService.publishCheck(workshopId!),
    enabled: Boolean(workshopId) && (options?.enabled ?? true),
  });
}

// --- Learners ---

export function useWorkshopsPublic(options?: { enabled?: boolean }) {
  return useQuery<WorkshopPublicListResponse, ApiError>({
    queryKey: workshopPublicKeys.list(),
    queryFn: () => workshopsPublicService.list(),
    enabled: options?.enabled ?? true,
    staleTime: 60 * 1000,
  });
}

/** The meetings the signed-in person hosts or is invited to. */
export function useMyMeetings(options?: { enabled?: boolean }) {
  return useQuery<WorkshopPublicListResponse, ApiError>({
    queryKey: workshopPublicKeys.myMeetings(),
    queryFn: () => workshopsPublicService.myMeetings(),
    enabled: options?.enabled ?? true,
    staleTime: 30 * 1000,
  });
}

export function useWorkshopPublic(slug: string | null | undefined) {
  return useQuery<WorkshopPublic, ApiError>({
    queryKey: workshopPublicKeys.detail(slug ?? ""),
    queryFn: () => workshopsPublicService.get(slug!),
    enabled: Boolean(slug),
    staleTime: 60 * 1000,
    refetchInterval: (query) =>
      workshopRefetchInterval(query.state.data?.sessions ?? []),
  });
}

/** The signed-in learner's standing; not asked while signed out. */
export function useWorkshopViewer(
  slug: string | null | undefined,
  options: { enabled: boolean; refetchInterval?: number | false },
) {
  return useQuery<WorkshopViewer, ApiError>({
    queryKey: workshopPublicKeys.viewer(slug ?? ""),
    queryFn: () => workshopsPublicService.viewer(slug!),
    enabled: Boolean(slug) && options.enabled,
    staleTime: 15 * 1000,
    refetchInterval: options.refetchInterval ?? false,
  });
}

/** Who is in a workshop, a page at a time, newest first. */
export function useWorkshopRegistrants(
  workshopId: string,
  filters: {
    search?: string;
    sources?: readonly string[];
    exclude?: boolean;
  },
) {
  return useInfiniteQuery<
    WorkshopRegistrantsResponse,
    ApiError,
    { pages: WorkshopRegistrantsResponse[] },
    readonly unknown[],
    number
  >({
    queryKey: [...workshopKeys.registrants(workshopId), filters],
    queryFn: ({ pageParam }) =>
      workshopsService.listRegistrants(workshopId, {
        ...filters,
        page: pageParam,
      }),
    initialPageParam: 1,
    getNextPageParam: (_last, pages, page) =>
      pages.reduce((sum, { items }) => sum + items.length, 0) <
      (pages.at(-1)?.total ?? 0)
        ? page + 1
        : undefined,
    placeholderData: keepPreviousData,
    staleTime: 15 * 1000,
  });
}

/** How soon a class must be for the home to keep checking on it. */
const HOME_WATCH_MS = 30 * 60_000;

/**
 * The workshops at the top of the learner's home (theirs and open ones,
 * live first). While one is running or starts within half an hour it is
 * asked for again every 30 s, so a host starting early shows as Live now.
 */
export function useWorkshopHomeList(options: { enabled: boolean }) {
  return useQuery<WorkshopHomeList, ApiError>({
    queryKey: workshopPublicKeys.home(),
    queryFn: () => workshopsPublicService.homeList(),
    enabled: options.enabled,
    staleTime: 30 * 1000,
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      // Only their own classes poll fast: an open class running elsewhere
      // in the academy shouldn't make every learner ask every 30 s.
      const near = items.some(
        (item) =>
          item.registered &&
          (item.state !== "upcoming" ||
            new Date(item.startsAt).getTime() - Date.now() < HOME_WATCH_MS),
      );
      // Otherwise a slow check, so a new class or meeting shows up in the
      // menu (a learner's Live) without a reload.
      return near ? 30 * 1000 : 5 * 60 * 1000;
    },
    refetchIntervalInBackground: false,
  });
}

/** A course workshop's course sections, for the recording lesson's picker. */
export function useWorkshopCourseSections(
  workshopId: string,
  options: { enabled: boolean },
) {
  return useQuery<WorkshopCourseSectionsResponse, ApiError>({
    queryKey: [...workshopKeys.all, "admin", "course-sections", workshopId],
    queryFn: () => workshopsService.courseSections(workshopId),
    enabled: options.enabled,
    staleTime: 60 * 1000,
  });
}

/** Whether the signed-in learner is in each listed workshop. */
export function useWorkshopStandings(options: { enabled: boolean }) {
  return useQuery<WorkshopStandingsResponse, ApiError>({
    queryKey: workshopPublicKeys.standings(),
    queryFn: () => workshopsPublicService.standings(),
    enabled: options.enabled,
    staleTime: 30 * 1000,
  });
}
