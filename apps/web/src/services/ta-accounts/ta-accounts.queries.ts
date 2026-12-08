import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
  NoticesSender,
  TaAccountListResponse,
  TaAccountOfMainResponse,
  TaAccountResponse,
  TaActivityResponse,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { noticesSenderKeys, taAccountKeys } from "./ta-accounts.keys";
import { noticesSenderService, taAccountsService } from "./ta-accounts.service";

export function useTaAccounts(options?: { enabled?: boolean }) {
  return useQuery<TaAccountListResponse, ApiError>({
    queryKey: taAccountKeys.list(),
    queryFn: () => taAccountsService.list(),
    enabled: options?.enabled ?? true,
  });
}

/** The TA account linked to a learner, or null with the email to offer. */
export function useTaAccountOfLearner(
  mainUserId: string | null | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery<TaAccountOfMainResponse, ApiError>({
    queryKey: taAccountKeys.ofMain(mainUserId ?? ""),
    queryFn: () => taAccountsService.ofMain(mainUserId!),
    enabled: Boolean(mainUserId) && (options?.enabled ?? true),
  });
}

export function useTaAccount(userId: string | null | undefined) {
  return useQuery<TaAccountResponse, ApiError>({
    queryKey: taAccountKeys.one(userId ?? ""),
    queryFn: () => taAccountsService.get(userId!),
    enabled: Boolean(userId),
  });
}

/** Newest first; older events load as the list scrolls. */
export function useTaActivity(userId: string | null | undefined) {
  return useInfiniteQuery<TaActivityResponse, ApiError>({
    queryKey: taAccountKeys.activity(userId ?? ""),
    queryFn: ({ pageParam }) =>
      taAccountsService.activity(
        userId!,
        (pageParam as string | undefined) ?? undefined,
      ),
    initialPageParam: undefined,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: Boolean(userId),
  });
}

export function useNoticesSender(options?: { enabled?: boolean }) {
  return useQuery<NoticesSender, ApiError>({
    queryKey: noticesSenderKeys.all,
    queryFn: () => noticesSenderService.get(),
    enabled: options?.enabled ?? true,
  });
}
