import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CreateSettingsRequest,
  SettingsRecord,
  SettingsResponse,
  UpdateSettingsRequest,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { settingsKeys } from "./settings.keys";
import { useSettingsAccountId } from "./settings.queries";
import { settingsService } from "./settings.service";

function storeRecord(
  queryClient: ReturnType<typeof useQueryClient>,
  accountId: string | null,
  record: SettingsRecord,
) {
  queryClient.setQueryData<SettingsResponse>(settingsKeys.account(accountId), {
    settings: record,
  });
}

/** Saves settings.json for the first time; a second create answers 409. */
export function useCreateSettings() {
  const queryClient = useQueryClient();
  const accountId = useSettingsAccountId();
  return useMutation<
    SettingsRecord,
    ApiError,
    CreateSettingsRequest["settings"]
  >({
    mutationFn: (settings) => settingsService.create(settings),
    onSuccess: (record) => {
      storeRecord(queryClient, accountId, record);
    },
  });
}

/** Replaces settings.json under the revision the editor loaded. */
export function useUpdateSettings() {
  const queryClient = useQueryClient();
  const accountId = useSettingsAccountId();
  return useMutation<
    SettingsRecord,
    ApiError,
    {
      revision: number;
      settings: UpdateSettingsRequest["settings"];
    }
  >({
    mutationFn: ({ revision, settings }) =>
      settingsService.update(revision, settings),
    onSuccess: (record) => {
      storeRecord(queryClient, accountId, record);
    },
  });
}
