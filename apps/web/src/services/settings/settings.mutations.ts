import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CreateSettingsRequest,
  SettingsRecord,
  SettingsResponse,
  SettingsRevisionSummary,
  UpdateSettingsRequest,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { authStore } from "../../store/auth.store";
import { settingsKeys } from "./settings.keys";
import { settingsService } from "./settings.service";

function activeAccountId(): string | null {
  return authStore.getState().user?.id ?? null;
}

/**
 * A delayed response must not replace a newer document another flow (for
 * example a palette sync) already published. Equal revisions are accepted.
 */
export function shouldPublishSettingsRecord(
  existing: SettingsRecord | null | undefined,
  incoming: SettingsRecord,
): boolean {
  return !existing || incoming.revision >= existing.revision;
}

export function publishSettingsRecord(
  queryClient: ReturnType<typeof useQueryClient>,
  accountId: string | null,
  record: SettingsRecord,
): boolean {
  // Never publish a response from an account that is no longer signed in.
  if (!accountId || activeAccountId() !== accountId) return false;
  const key = settingsKeys.account(accountId);
  const existing =
    queryClient.getQueryData<SettingsResponse>(key)?.settings ?? null;
  if (!shouldPublishSettingsRecord(existing, record)) return false;
  queryClient.setQueryData<SettingsResponse>(key, { settings: record });
  return true;
}

interface CreateSettingsVariables {
  accountId: string | null;
  settings: CreateSettingsRequest["settings"];
}

interface UpdateSettingsVariables {
  accountId: string | null;
  revision: number;
  settings: UpdateSettingsRequest["settings"];
}

/** Saves settings.json for the first time; a second create answers 409. */
export function useCreateSettings() {
  const queryClient = useQueryClient();
  return useMutation<SettingsRecord, ApiError, CreateSettingsVariables>({
    mutationFn: async ({ accountId, settings }) => {
      if (!accountId || activeAccountId() !== accountId) {
        throw new Error(
          "The active account changed before settings.json was saved.",
        );
      }
      return settingsService.create(accountId, settings);
    },
    // Bind the result to the account that started the request. The active
    // account can change while it is in flight; its answer must not be
    // published under the next account's cache key.
    onSuccess: (record, variables) => {
      if (activeAccountId() !== variables.accountId) return;
      publishSettingsRecord(queryClient, variables.accountId, record);
    },
  });
}

/** Applies settings.json and records a revision when the effective theme changes. */
export function useApplySettings() {
  const queryClient = useQueryClient();
  return useMutation<SettingsRecord, ApiError, UpdateSettingsVariables>({
    mutationFn: async ({ accountId, revision, settings }) => {
      if (!accountId || activeAccountId() !== accountId) {
        throw new Error(
          "The active account changed before settings.json was saved.",
        );
      }
      return settingsService.apply(accountId, revision, settings);
    },
    onSuccess: (record, variables) => {
      if (activeAccountId() !== variables.accountId) return;
      publishSettingsRecord(queryClient, variables.accountId, record);
      queryClient.invalidateQueries({
        queryKey: settingsKeys.revisions(variables.accountId),
      });
    },
  });
}

interface RenameSettingsRevisionVariables {
  accountId: string | null;
  revisionId: string;
  name: string;
}

export function useRenameSettingsRevision() {
  const queryClient = useQueryClient();
  return useMutation<
    SettingsRevisionSummary,
    ApiError,
    RenameSettingsRevisionVariables
  >({
    mutationFn: async ({ accountId, revisionId, name }) => {
      if (!accountId || activeAccountId() !== accountId) {
        throw new Error(
          "The active account changed before the revision was renamed.",
        );
      }
      return settingsService.renameRevision(accountId, revisionId, name);
    },
    onSuccess: (_result, variables) => {
      if (activeAccountId() !== variables.accountId) return;
      queryClient.invalidateQueries({
        queryKey: settingsKeys.revisions(variables.accountId),
      });
    },
  });
}

/** Replaces settings.json under the revision the editor loaded. */
export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation<SettingsRecord, ApiError, UpdateSettingsVariables>({
    mutationFn: async ({ accountId, revision, settings }) => {
      if (!accountId || activeAccountId() !== accountId) {
        throw new Error(
          "The active account changed before settings.json was saved.",
        );
      }
      return settingsService.update(accountId, revision, settings);
    },
    onSuccess: (record, variables) => {
      if (activeAccountId() !== variables.accountId) return;
      publishSettingsRecord(queryClient, variables.accountId, record);
    },
  });
}
