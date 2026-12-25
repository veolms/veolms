import type { Generated } from "kysely";

export interface UserSettingsRevisionTable {
  id: Generated<string>;
  owner_id: string;
  sequence: number;
  settings: unknown;
  settings_version: number;
  display_name: string | null;
  created_at: Generated<Date>;
}
