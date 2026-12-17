import type { Generated } from "kysely";

/**
 * One learner's settings.json. `settings` is a `settingsDocumentSchema` from
 * `@veolms/contracts`; `settings_version` mirrors the envelope version so a
 * future migration can select rows without opening the JSON.
 */
export interface UserSettingsTable {
  owner_id: string;
  settings: unknown;
  settings_version: number;
  revision: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
