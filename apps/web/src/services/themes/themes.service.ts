import type {
  CreateThemeRequest,
  DeleteThemeResponse,
  ThemeListResponse,
  ThemeRecord,
  UpdateThemeRequest,
} from "@veolms/contracts/theme";

import { api } from "../../lib/api-client";

const enc = encodeURIComponent;

/** The signed-in learner's private custom themes. */
export const themesService = {
  list(): Promise<ThemeListResponse> {
    return api.get("/themes");
  },

  get(themeId: string): Promise<ThemeRecord> {
    return api.get(`/themes/${enc(themeId)}`);
  },

  create(document: CreateThemeRequest["document"]): Promise<ThemeRecord> {
    return api.post("/themes", { document });
  },

  update(
    themeId: string,
    revision: number,
    document: UpdateThemeRequest["document"],
  ): Promise<ThemeRecord> {
    return api.put(`/themes/${enc(themeId)}`, { revision, document });
  },

  remove(themeId: string): Promise<DeleteThemeResponse> {
    return api.delete(`/themes/${enc(themeId)}`);
  },
};
