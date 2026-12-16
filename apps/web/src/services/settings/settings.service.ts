import {
  SETTINGS_ACCOUNT_HEADER,
  type CreateSettingsRequest,
  type SettingsRecord,
  type SettingsResponse,
  type UpdateSettingsRequest,
} from "@veolms/contracts";

import { api, type ApiRequestConfig } from "../../lib/api-client";

function accountRequest(accountId: string): ApiRequestConfig {
  return { headers: { [SETTINGS_ACCOUNT_HEADER]: accountId } };
}

/** The signed-in learner's one settings.json, bound to the account asking. */
export const settingsService = {
  get(accountId: string): Promise<SettingsResponse> {
    return api.get("/settings", accountRequest(accountId));
  },

  create(
    accountId: string,
    settings: CreateSettingsRequest["settings"],
  ): Promise<SettingsRecord> {
    return api.post("/settings", { settings }, accountRequest(accountId));
  },

  update(
    accountId: string,
    revision: number,
    settings: UpdateSettingsRequest["settings"],
  ): Promise<SettingsRecord> {
    return api.put(
      "/settings",
      { revision, settings },
      accountRequest(accountId),
    );
  },
};
