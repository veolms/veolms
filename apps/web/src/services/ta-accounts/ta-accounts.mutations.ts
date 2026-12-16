import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CreateTaAccountRequest,
  NoticesSender,
  TaAccountResponse,
  TaAdminSignInResponse,
  UpdateNoticesSenderRequest,
  UpdateTaAccountRequest,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { chatKeys } from "../chat/chat.keys";
import { teamKeys } from "../team/team.keys";
import { noticesSenderKeys, taAccountKeys } from "./ta-accounts.keys";
import { noticesSenderService, taAccountsService } from "./ta-accounts.service";

/** A TA account change shows in the team's lists (its roles, its tag). */
function useTeamRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: teamKeys.all });
}

export function useCreateTaAccount() {
  const refresh = useTeamRefresh();
  return useMutation<TaAccountResponse, ApiError, CreateTaAccountRequest>({
    mutationFn: (payload) => taAccountsService.create(payload),
    onSuccess: refresh,
  });
}

export function useUpdateTaAccount() {
  const refresh = useTeamRefresh();
  return useMutation<
    TaAccountResponse,
    ApiError,
    { userId: string; payload: UpdateTaAccountRequest }
  >({
    mutationFn: ({ userId, payload }) =>
      taAccountsService.update(userId, payload),
    onSuccess: refresh,
  });
}

export function useRemoveTaAccount() {
  const refresh = useTeamRefresh();
  return useMutation<{ message: string }, ApiError, string>({
    mutationFn: (userId) => taAccountsService.remove(userId),
    onSuccess: refresh,
  });
}

/** "Sign in as this TA"; the request shows in the account's activity. */
export function useRequestTaAdminSignIn() {
  const queryClient = useQueryClient();
  return useMutation<TaAdminSignInResponse, ApiError, string>({
    mutationFn: (userId) => taAccountsService.requestAdminSignIn(userId),
    onSuccess: (_data, userId) =>
      queryClient.invalidateQueries({
        queryKey: taAccountKeys.activity(userId),
      }),
  });
}

/** The notices chat shows its new name and picture in every chat list. */
function useNoticesRefresh() {
  const queryClient = useQueryClient();
  return (sender: NoticesSender) => {
    queryClient.setQueryData(noticesSenderKeys.all, sender);
    return queryClient.invalidateQueries({ queryKey: chatKeys.all });
  };
}

export function useUpdateNoticesSender() {
  const refresh = useNoticesRefresh();
  return useMutation<NoticesSender, ApiError, UpdateNoticesSenderRequest>({
    mutationFn: (payload) => noticesSenderService.update(payload),
    onSuccess: refresh,
  });
}

export function useUploadNoticesSenderLogo() {
  const refresh = useNoticesRefresh();
  return useMutation<NoticesSender, ApiError | Error, File>({
    mutationFn: (file) => noticesSenderService.uploadLogo(file),
    onSuccess: refresh,
  });
}
