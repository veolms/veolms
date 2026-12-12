import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  CreateThemeRequest,
  DeleteThemeResponse,
  ThemeListResponse,
  ThemeRecord,
  UpdateThemeRequest,
} from "@veolms/contracts/theme";

import type { ApiError } from "../../lib/api-error";
import { themesKeys } from "./themes.keys";
import { useThemesAccountId } from "./themes.queries";
import { themesService } from "./themes.service";

function toSummary(record: ThemeRecord) {
  const { document: _document, ...summary } = record;
  return summary;
}

function storeRecord(
  queryClient: QueryClient,
  accountId: string | null,
  record: ThemeRecord,
) {
  queryClient.setQueryData(themesKeys.detail(accountId, record.id), record);
  const listKey = themesKeys.list(accountId);
  queryClient.setQueryData<ThemeListResponse>(listKey, (previous) => {
    if (!previous) return previous;
    const summary = toSummary(record);
    return {
      themes: [
        summary,
        ...previous.themes.filter((theme) => theme.id !== record.id),
      ],
    };
  });
}

function forgetRecord(
  queryClient: QueryClient,
  accountId: string | null,
  themeId: string,
) {
  queryClient.removeQueries({
    queryKey: themesKeys.detail(accountId, themeId),
    exact: true,
  });
  const listKey = themesKeys.list(accountId);
  queryClient.setQueryData<ThemeListResponse>(listKey, (previous) =>
    previous
      ? {
          themes: previous.themes.filter((theme) => theme.id !== themeId),
        }
      : previous,
  );
}

export function useCreateTheme() {
  const queryClient = useQueryClient();
  const accountId = useThemesAccountId();
  return useMutation<ThemeRecord, ApiError, CreateThemeRequest["document"]>({
    mutationFn: (document) => themesService.create(document),
    onSuccess: (record) => {
      storeRecord(queryClient, accountId, record);
    },
  });
}

export function useUpdateTheme() {
  const queryClient = useQueryClient();
  const accountId = useThemesAccountId();
  return useMutation<
    ThemeRecord,
    ApiError,
    {
      themeId: string;
      revision: number;
      document: UpdateThemeRequest["document"];
    }
  >({
    mutationFn: ({ themeId, revision, document }) =>
      themesService.update(themeId, revision, document),
    onSuccess: (record) => {
      storeRecord(queryClient, accountId, record);
    },
    onError: (error, { themeId }) => {
      if (error.code !== "THEME_NOT_FOUND") return;
      forgetRecord(queryClient, accountId, themeId);
    },
  });
}

export function useDeleteTheme() {
  const queryClient = useQueryClient();
  const accountId = useThemesAccountId();
  return useMutation<DeleteThemeResponse, ApiError, string>({
    mutationFn: (themeId) => themesService.remove(themeId),
    onSuccess: (_result, themeId) => {
      forgetRecord(queryClient, accountId, themeId);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: themesKeys.list(accountId),
      });
    },
  });
}
