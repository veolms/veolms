import type {
  CreateSettingsRequest,
  SettingsRecord,
  SettingsResponse,
  UpdateSettingsRequest,
} from "@veolms/contracts";

import { api } from "../../lib/api-client";

/** The signed-in learner's one settings.json. */
export const settingsService = {
  get(): Promise<SettingsResponse> {
    return api.get("/settings");
  },

  create(settings: CreateSettingsRequest["settings"]): Promise<SettingsRecord> {
    return api.post("/settings", { settings });
  },

  update(
    revision: number,
    settings: UpdateSettingsRequest["settings"],
  ): Promise<SettingsRecord> {
    return api.put("/settings", { revision, settings });
  },
};
