import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  SettingsResponse,
  SettingsRevisionDetailResponse,
  SettingsRevisionListResponse,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { authStore, useAuthStore } from "../../store/auth.store";
import { settingsKeys } from "./settings.keys";
import { shouldPublishSettingsRecord } from "./settings.mutations";
import { settingsService } from "./settings.service";

/** The signed-in account's id, which scopes the cached settings answer. */
export function useSettingsAccountId(): string | null {
  return useAuthStore((state) => state.user?.id ?? null);
}

function assertCurrentAccount(accountId: string): void {
  if ((authStore.getState().user?.id ?? null) !== accountId) {
    throw new Error(
      "The signed-in account changed while settings.json was loading.",
    );
  }
}

/**
 * The account's settings.json, or `{ settings: null }` until it is first
 * saved. The server is the source of truth; the shell only keeps an
 * account-scoped local snapshot of the last applied theme for an immediate
 * first paint (not an offline copy of settings.json). This cache is in-memory
 * only and is not a service-worker cache.
 */
export function useSettings(enabled = true) {
  const accountId = useSettingsAccountId();
  const queryClient = useQueryClient();
  return useQuery<SettingsResponse, ApiError>({
    queryKey: settingsKeys.account(accountId),
    queryFn: async () => {
      if (!accountId) {
        throw new Error("No account is signed in.");
      }
      assertCurrentAccount(accountId);
      const key = settingsKeys.account(accountId);
      const response = await settingsService.get(accountId);
      // The request carries the initiating account id, and the API rejects a
      // session that differs from it. Also refuse to publish an answer in
      // this tab if its account changed while the request was in flight.
      assertCurrentAccount(accountId);
      const cached =
        queryClient.getQueryData<SettingsResponse>(key)?.settings ?? null;
      // A slower read (including an empty one) must not replace a newer save
      // already in the cache.
      if (
        cached &&
        (!response.settings ||
          !shouldPublishSettingsRecord(cached, response.settings))
      ) {
        return { settings: cached };
      }
      return response;
    },
    enabled: enabled && Boolean(accountId),
  });
}

export function useSettingsRevisions(enabled = true) {
  const accountId = useSettingsAccountId();
  return useQuery<SettingsRevisionListResponse, ApiError>({
    queryKey: settingsKeys.revisions(accountId),
    queryFn: async () => {
      if (!accountId) throw new Error("No account is signed in.");
      assertCurrentAccount(accountId);
      const response = await settingsService.listRevisions(accountId);
      assertCurrentAccount(accountId);
      return response;
    },
    enabled: enabled && Boolean(accountId),
  });
}

export function useSettingsRevision(revisionId: string | null, enabled = true) {
  const accountId = useSettingsAccountId();
  return useQuery<SettingsRevisionDetailResponse, ApiError>({
    queryKey: settingsKeys.revision(accountId, revisionId ?? ""),
    queryFn: async () => {
      if (!accountId || !revisionId) {
        throw new Error("No revision is selected.");
      }
      assertCurrentAccount(accountId);
      const response = await settingsService.getRevision(accountId, revisionId);
      assertCurrentAccount(accountId);
      return response;
    },
    enabled: enabled && Boolean(accountId) && Boolean(revisionId),
  });
}
