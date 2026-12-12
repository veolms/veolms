import { useQuery } from "@tanstack/react-query";
import type { ThemeListResponse, ThemeRecord } from "@veolms/contracts/theme";

import type { ApiError } from "../../lib/api-error";
import { useAuthStore } from "../../store/auth.store";
import { themesKeys } from "./themes.keys";
import { themesService } from "./themes.service";

/** The signed-in account's id, which scopes every cached theme answer. */
export function useThemesAccountId(): string | null {
  return useAuthStore((state) => state.user?.id ?? null);
}

export function useThemes(enabled = true) {
  const accountId = useThemesAccountId();
  return useQuery<ThemeListResponse, ApiError>({
    queryKey: themesKeys.list(accountId),
    queryFn: () => themesService.list(),
    enabled: enabled && Boolean(accountId),
  });
}

export function useTheme(themeId: string | undefined) {
  const accountId = useThemesAccountId();
  return useQuery<ThemeRecord, ApiError>({
    queryKey: themesKeys.detail(accountId, themeId ?? ""),
    queryFn: () => themesService.get(themeId!),
    enabled: Boolean(accountId && themeId),
    retry: false,
  });
}
