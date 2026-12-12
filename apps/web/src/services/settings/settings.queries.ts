import { useQuery } from "@tanstack/react-query";
import type { SettingsResponse } from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { useAuthStore } from "../../store/auth.store";
import { settingsKeys } from "./settings.keys";
import { settingsService } from "./settings.service";

/** The signed-in account's id, which scopes the cached settings answer. */
export function useSettingsAccountId(): string | null {
  return useAuthStore((state) => state.user?.id ?? null);
}

/**
 * The account's settings.json, or `{ settings: null }` until it is first
 * saved. The server is the source of truth; the shell only keeps a local
 * copy of the last applied theme for an immediate first paint.
 */
export function useSettings(enabled = true) {
  const accountId = useSettingsAccountId();
  return useQuery<SettingsResponse, ApiError>({
    queryKey: settingsKeys.account(accountId),
    queryFn: () => settingsService.get(),
    enabled: enabled && Boolean(accountId),
  });
}
