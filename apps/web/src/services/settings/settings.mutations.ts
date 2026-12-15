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
  queryClient.setQueryData<SettingsResponse>(settingsKeys.account(accountId), {
    settings: record,
  });
}

interface SettingsMutationContext {
  accountId: string | null;
}

/** Saves settings.json for the first time; a second create answers 409. */
export function useCreateSettings() {
  const queryClient = useQueryClient();
  return useMutation<
    SettingsRecord,
    ApiError,
    CreateSettingsRequest["settings"],
    SettingsMutationContext
  >({
    mutationFn: (settings) => settingsService.create(settings),
    // Bind the result to the account that started the request. The active
    // account can change while it is in flight; its answer must not be
    // published under the next account's cache key.
    onMutate: () => ({ accountId: activeAccountId() }),
    onSuccess: (record, _settings, context) => {
      if (activeAccountId() !== context.accountId) return;
      storeRecord(queryClient, context.accountId, record);
    },
  });
}

/** Replaces settings.json under the revision the editor loaded. */
export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation<
    SettingsRecord,
    ApiError,
    {
      revision: number;
      settings: UpdateSettingsRequest["settings"];
    },
    SettingsMutationContext
  >({
    mutationFn: ({ revision, settings }) =>
      settingsService.update(revision, settings),
    onMutate: () => ({ accountId: activeAccountId() }),
    onSuccess: (record, _variables, context) => {
      if (activeAccountId() !== context.accountId) return;
      storeRecord(queryClient, context.accountId, record);
    },
  });
}
