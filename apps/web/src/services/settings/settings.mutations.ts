import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CreateSettingsRequest,
  SettingsRecord,
  SettingsResponse,
  UpdateSettingsRequest,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { authStore } from "../../store/auth.store";
import { settingsKeys } from "./settings.keys";
import { settingsService } from "./settings.service";

function activeAccountId(): string | null {
  return authStore.getState().user?.id ?? null;
}

function storeRecord(
  queryClient: ReturnType<typeof useQueryClient>,
  accountId: string | null,
  record: SettingsRecord,
) {
  const key = settingsKeys.account(accountId);
  const existing =
    queryClient.getQueryData<SettingsResponse>(key)?.settings ?? null;
  // A background palette sync can publish a newer revision while an older
  // save is still answering; never replace the newer document.
  if (existing && existing.revision > record.revision) return;
  queryClient.setQueryData<SettingsResponse>(key, { settings: record });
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
      if (activeAccountId() !== accountId) {
        throw new Error(
          "The active account changed before settings.json was saved.",
        );
      }
      return settingsService.create(settings);
    },
    // Bind the result to the account that started the request. The active
    // account can change while it is in flight; its answer must not be
    // published under the next account's cache key.
    onSuccess: (record, variables) => {
      if (activeAccountId() !== variables.accountId) return;
      storeRecord(queryClient, variables.accountId, record);
    },
  });
}

/** Replaces settings.json under the revision the editor loaded. */
export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation<SettingsRecord, ApiError, UpdateSettingsVariables>({
    mutationFn: async ({ accountId, revision, settings }) => {
      if (activeAccountId() !== accountId) {
        throw new Error(
          "The active account changed before settings.json was saved.",
        );
      }
      return settingsService.update(revision, settings);
    },
    onSuccess: (record, variables) => {
      if (activeAccountId() !== variables.accountId) return;
      storeRecord(queryClient, variables.accountId, record);
    },
  });
}
